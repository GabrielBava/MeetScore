/**
 * MeetScore — análise local da reunião (pura, sem DOM e sem rede).
 *
 * - Métricas exatas usadas sempre (com ou sem IA): tempo de fala, vícios de
 *   linguagem, palavras-chave por lado (consultor × lead), BANT e acordos.
 * - `buildHeuristicAnalysis()`: avaliação completa SEM IA (estimativa a partir
 *   das etapas detectadas). Tem o mesmo formato da análise feita pela IA, para
 *   que relatório e PDF tratem as duas da mesma forma.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});
  const req = (p) => (typeof require === 'function' ? require(p) : null);
  const models = MS.auditModels || req('./audit-models.js');
  const conduction = MS.conduction || req('./conduction.js');
  const utils = MS.utils || req('./utils.js');
  const { foldText, findAll, getModel, computeFinalScore, classify } = models;
  const { snippet } = conduction;
  const { normalizeSpaces, formatDuration } = utils;

  // ------------------------------------------------------- vícios de linguagem

  const LANGUAGE_HABITS = [
    { expression: 'né', patterns: ['ne(?![a-z])'], correction: "Troque por uma pergunta de confirmação real ('faz sentido para você?') ou por uma pausa." },
    { expression: 'tipo', patterns: ['tipo(?! de)(?![a-z])'], correction: "Use 'por exemplo' ou vá direto ao ponto." },
    { expression: 'na verdade', patterns: ['na verdade'], correction: 'Corte: a expressão enfraquece o que foi dito antes.' },
    { expression: 'basicamente', patterns: ['basicamente'], correction: 'Corte e explique o ponto principal diretamente.' },
    { expression: 'entendeu?', patterns: ['entendeu'], correction: "Prefira 'o que você acha?' para checar o entendimento sem soar condescendente." },
    { expression: 'aí', patterns: ['ai(?![a-z])'], correction: "Use conectores como 'em seguida', 'depois' ou 'com isso'." },
    { expression: 'tá / tá bom', patterns: ['ta bom', 'ta(?![a-z])'], correction: "Confirme com frases completas ('perfeito, combinado')." },
    { expression: 'beleza / show', patterns: ['beleza', 'show(?![a-z])'], correction: 'Evite informalidade excessiva em momentos de decisão.' },
    { expression: 'ok', patterns: ['ok(?![a-z])'], correction: 'Varie as confirmações e valide o entendimento do cliente.' },
    { expression: 'meio que', patterns: ['meio que'], correction: "Seja assertivo: elimine 'meio que'." },
    { expression: 'enfim', patterns: ['enfim'], correction: 'Feche o raciocínio com uma conclusão clara em vez de abandoná-lo.' },
    { expression: 'então (excesso)', patterns: ['entao'], correction: "Evite abrir frases com 'então'; comece pela ideia principal.", minPerMin: 1 },
    {
      expression: 'gerundismo',
      patterns: ['(vou|vamos|vai|ira|iremos) estar (te |lhe |o |a |os |as )?[a-z]+ndo'],
      correction: "Use o verbo direto: 'vou enviar' em vez de 'vou estar enviando'.",
    },
    {
      expression: 'diminutivos',
      patterns: ['rapidinho', 'minutinho', 'segundinho', 'momentinho', 'probleminha', 'valorzinho', 'parcelinha', 'pouquinho', 'dinheirinho'],
      correction: "Diminutivos ('parcelinha', 'rapidinho') reduzem a autoridade; use a forma neutra.",
    },
    { expression: 'a nível de', patterns: ['a nivel de'], correction: "Use 'em termos de' ou 'quanto a'." },
    { expression: 'hum / ahn / éh', patterns: ['hum+(?![a-z])', 'ahn+(?![a-z])', 'eh+(?![a-z])'], correction: 'Uma pausa silenciosa transmite mais segurança que sons de preenchimento.' },
  ];

  const STOPWORDS = new Set(
    (
      'a o e de da do das dos em no na nos nas um uma uns umas que se por para pra pro com como mais mas ou ao aos ' +
      'isso isto esse essa este esta esses essas estes estas aquele aquela aquilo ele ela eles elas eu voce voces vc ' +
      'nos meu minha meus minhas seu sua seus suas teu tua dele dela lhe me te ja nao sim muito muita muitos muitas ' +
      'pouco bem tambem ainda so sobre entre ate depois antes quando onde porque pois entao assim aqui ali la agora ' +
      'hoje tudo todo toda todos todas cada qual quais quem quanto quanta outro outra outros outras mesmo mesma ser ' +
      'estar esta estou estamos estao era foram foi sera seria tem tenho temos tinha ter ha haver vai vou vamos ir ' +
      'fazer faz fiz feito pode posso podemos poderia deve dever acho achar sabe saber dizer disse falar fala falei ' +
      'gente coisa coisas tipo ne ai ta ok certo beleza show hum ahn eh entendeu claro exatamente realmente porque ' +
      'pela pelo pelas pelos num numa dum duma esse aquela aquelas aqueles algum alguma alguns algumas nada nenhum ' +
      'sempre nunca vezes vez dia dias ano anos mes meses semana tempo bom boa legal perfeito obrigado obrigada tudo ' +
      'deixa deixar vamos vem veio estava estive tava tive teve tivemos olha olhar ver vendo vejo queria quero ' +
      'quer pouquinho momento parte forma jeito caso dentro fora lado vou ia iam fica ficar ficou'
    ).split(/\s+/)
  );

  const BANT = {
    budget: {
      label: 'Budget (Orçamento)',
      patterns: [
        'orcamento', 'quanto (voce )?(pode|consegue|quer|pretende) (pagar|investir|guardar|desembolsar)', 'cabe no (seu )?(bolso|orcamento)',
        'r\\$ ?\\d', '\\d+ (mil )?reais', 'por mes', 'renda', 'parcela de', 'investir',
      ],
    },
    authority: {
      label: 'Authority (Autoridade)',
      patterns: [
        'decis(ao|or)', 'quem decide', '(minha|meu) (esposa|marido|socio|socia|mulher)', 'decidir (junto|sozinh)', 'aprovar',
        'conversar com (a |o )?(minha|meu)',
      ],
    },
    need: {
      label: 'Need (Necessidade)',
      patterns: ['preciso', 'quero', 'objetivo', 'sonho', 'meta', 'necessidade', 'gostaria', 'plano (de|para)', 'realizar'],
    },
    timeline: {
      label: 'Timeline (Prazo)',
      patterns: [
        'prazo', 'quando (voce )?(pretende|quer|precisa)', 'este ano', 'esse ano', 'ano que vem', 'proximo ano', 'daqui a \\d+',
        '\\d+ (meses|anos)', 'urgente', 'o quanto antes', '(curto|medio|longo) prazo',
      ],
    },
  };

  const COMMITMENTS = [
    'vou (te |lhe )?(enviar|mandar|encaminhar|ligar|retornar|verificar|agendar|preparar|separar|confirmar)',
    'te (envio|mando|ligo|retorno|confirmo)', 'fica combinado', 'ficou (combinado|marcado)', 'combinado', 'marcamos',
    'agendad[oa]', '(vamos|podemos) (marcar|agendar)', 'proxima reuniao', 'me (manda|envia|passa)',
    'voce (vai|pode) (me )?(enviar|mandar|conversar|falar|separar|confirmar)',
  ];

  // ------------------------------------------------------------------ helpers

  function prepare(entries, opts) {
    const o = opts || {};
    const start = o.meetingStartedAt || (entries[0] && entries[0].startedAt) || 0;
    const isC = o.isConsultant || (() => false);
    const known = entries.some((e) => isC(e.speaker));
    return {
      known,
      items: entries
        .filter((e) => e && e.text)
        .map((e) => {
          const text = normalizeSpaces(e.text);
          const consultant = known ? isC(e.speaker) : true;
          return { entry: e, text, folded: foldText(text), at: Math.max(0, Math.floor((e.startedAt - start) / 1000)), consultant };
        }),
    };
  }

  function minutesOf(items, durationSec) {
    if (durationSec) return Math.max(1, durationSec / 60);
    const last = items[items.length - 1];
    return Math.max(1, ((last && last.at) || 60) / 60);
  }

  function languageHabits(entries, opts) {
    const { items } = prepare(entries, opts);
    const mine = items.filter((it) => it.consultant);
    const minutes = minutesOf(items, opts && opts.durationSec);
    const out = [];
    for (const habit of LANGUAGE_HABITS) {
      let count = 0;
      let example = null;
      for (const it of mine) {
        const found = findAll(it.folded, habit.patterns);
        if (!found.length) continue;
        count += found.length;
        if (!example) example = { at: it.at, quote: snippet(it.text, found[0].index, 110) };
      }
      const perMin = count / minutes;
      if (!count || (habit.minPerMin && perMin < habit.minPerMin)) continue;
      out.push({ expression: habit.expression, count, per_minute: Math.round(perMin * 10) / 10, example, correction: habit.correction });
    }
    return out.sort((a, b) => b.count - a.count);
  }

  function keywords(entries, opts, limit) {
    const { items, known } = prepare(entries, opts);
    const n = limit || 12;
    const count = (list) => {
      const map = new Map();
      for (const it of list) {
        for (const raw of it.folded.split(/[^a-z0-9$]+/)) {
          if (raw.length < 4 || STOPWORDS.has(raw) || /^\d+$/.test(raw)) continue;
          map.set(raw, (map.get(raw) || 0) + 1);
        }
      }
      return Array.from(map.entries())
        .filter(([, c]) => c >= 2)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, n)
        .map(([term, c]) => ({ term, count: c }));
    };
    return {
      consultant: count(items.filter((it) => it.consultant)),
      lead: known ? count(items.filter((it) => !it.consultant)) : [],
    };
  }

  function bant(entries, opts) {
    const { items } = prepare(entries, opts);
    const out = {};
    for (const [key, def] of Object.entries(BANT)) {
      let leadHits = 0;
      let total = 0;
      const evidence = [];
      for (const it of items) {
        const found = findAll(it.folded, def.patterns);
        if (!found.length) continue;
        total += found.length;
        if (!it.consultant) leadHits += found.length;
        if (evidence.length < 2) evidence.push({ at: it.at, quote: snippet(it.text, found[0].index, 110) });
      }
      const status = leadHits >= 1 && total >= 2 ? 'identificado' : total >= 1 ? 'parcial' : 'nao_identificado';
      out[key] = {
        label: def.label,
        status,
        detail:
          status === 'identificado'
            ? 'O lead trouxe informações sobre o tema.'
            : status === 'parcial'
              ? 'Tema citado, mas sem confirmação clara do lead.'
              : 'Não identificado na conversa.',
        evidence,
      };
    }
    return out;
  }

  function actionPlan(entries, opts) {
    const { items } = prepare(entries, opts);
    const out = [];
    for (const it of items) {
      const found = findAll(it.folded, COMMITMENTS);
      if (!found.length) continue;
      out.push({ action: snippet(it.text, found[0].index, 140), owner: it.entry.speaker, deadline: '', at: it.at });
      if (out.length >= 10) break;
    }
    return out;
  }

  /** Métricas gerais (sempre locais). */
  function metrics(entries, opts, cond) {
    const { items, known } = prepare(entries, opts);
    const words = (list) => list.reduce((n, it) => n + it.text.split(' ').length, 0);
    const questions = items.filter((it) => it.consultant && /\?/.test(it.text)).length;
    return {
      duration_sec: (opts && opts.durationSec) || 0,
      consultant_known: known,
      talk: cond ? cond.talk : null,
      words_consultant: words(items.filter((it) => it.consultant)),
      words_lead: known ? words(items.filter((it) => !it.consultant)) : 0,
      consultant_questions: questions,
      entries: items.length,
    };
  }

  // ------------------------------------------------------- avaliação sem IA

  function heuristicStageScore(stage, s, triggered) {
    let score;
    let why;
    if (!s.done) {
      score = s.manual === false ? 1 : 2;
      why = 'Etapa não identificada na transcrição (detecção automática por palavras-chave).';
    } else if (!s.auto) {
      score = 6;
      why = 'Marcada manualmente como realizada durante a reunião.';
    } else {
      score = 6;
      if (s.parts) {
        const partsDone = Object.values(s.parts).filter((p) => p.count > 0);
        const all = Object.keys(s.parts).length;
        score = partsDone.length >= all ? 8 : partsDone.length >= Math.max(2, all - 1) ? 7 : 6;
        why = `Elementos identificados: ${partsDone.map((p) => p.label).join(', ') || '—'} (${partsDone.length} de ${all}).`;
      } else {
        if (s.distinct >= 5) score = 8;
        else if (s.distinct >= 3) score = 7;
        why = `Etapa identificada em ${formatDuration(s.detectedAt)} com ${s.distinct} indicador(es) distinto(s).`;
      }
      if (s.outOfOrder) {
        score -= 1;
        why += ' Executada fora da ordem prevista.';
      }
    }
    for (const alert of triggered) {
      const def = alert.def;
      if (def.penalize && def.penalize[stage.id]) {
        score -= def.penalize[stage.id];
        why += ` Penalizada pelo ${alert.code}.`;
      }
      if (def.cap && def.cap[stage.id] != null && score > def.cap[stage.id]) {
        score = def.cap[stage.id];
        why += ` Limitada pelo ${alert.code}.`;
      }
    }
    return { score: Math.max(0, Math.min(8, score)), why };
  }

  /**
   * Análise completa sem IA.
   * @param {Array} entries falas com falante resolvido
   * @param {object} opts { modelId, meetingStartedAt, isConsultant, consultantName, durationSec, overrides }
   */
  function buildHeuristicAnalysis(entries, opts) {
    const o = opts || {};
    const model = getModel(o.modelId);
    const cond = conduction.analyzeConduction(entries, model.id, {
      meetingStartedAt: o.meetingStartedAt,
      isConsultant: o.isConsultant,
      nowMs: o.meetingStartedAt && o.durationSec ? o.meetingStartedAt + o.durationSec * 1000 : undefined,
      overrides: o.overrides,
      final: true,
    });
    const triggered = cond.alerts.map((a) => Object.assign({}, a, { def: model.alerts.find((d) => d.code === a.code) }));

    const stages = model.stages.map((stage) => {
      const s = cond.stages.find((x) => x.id === stage.id);
      const { score, why } = heuristicStageScore(stage, s, triggered);
      return {
        id: stage.id,
        name: stage.name,
        weight: stage.weight,
        score,
        weighted: Math.round(score * stage.weight * 100) / 100,
        justification: why,
        evidence: s.evidence ? [{ at: s.detectedAt, quote: s.evidence }] : [],
        review_at: s.detectedAt,
      };
    });
    const scores = Object.fromEntries(stages.map((s) => [s.id, s.score]));
    const finalScore = computeFinalScore(model, scores);
    const band = classify(model, finalScore);
    const alerts = model.alerts.map((def) => {
      const hit = cond.alerts.find((a) => a.code === def.code);
      return {
        code: def.code,
        name: def.name,
        level: def.level,
        triggered: !!hit,
        at: hit ? hit.at : null,
        evidence: hit ? hit.evidence || '' : '',
        message: hit ? hit.message || def.trigger : '',
      };
    });

    const habits = languageHabits(entries, o);
    const kw = keywords(entries, o);
    const bantResult = bant(entries, o);
    const plan = actionPlan(entries, o);
    const met = metrics(entries, o, cond);

    const good = stages.filter((s) => s.score >= 7);
    const weak = stages.filter((s) => s.score < 6).sort((a, b) => b.weight - a.weight);
    const pct = cond.talk.consultantPct;

    // As etapas de maior peso aparecem uma a uma; as demais são agrupadas.
    const goodByWeight = good.slice().sort((a, b) => b.weight - a.weight || a.review_at - b.review_at);
    const positives = goodByWeight
      .slice(0, 4)
      .sort((a, b) => (a.review_at || 0) - (b.review_at || 0))
      .map((s) => ({ text: `${s.id}. ${s.name}: executada com consistência.`, at: s.review_at }));
    if (goodByWeight.length > 4) {
      positives.push({
        text: `Também executadas: ${goodByWeight
          .slice(4)
          .sort((a, b) => (a.review_at || 0) - (b.review_at || 0))
          .map((s) => `${s.id}. ${s.name}`)
          .join('; ')}.`,
        at: null,
      });
    }
    if (pct != null && pct <= 55) positives.push({ text: `Escuta ativa: o consultor falou ${pct}% do tempo, dando espaço ao cliente.`, at: null });
    if (cond.spin.I.count + cond.spin.N.count > 0) positives.push({ text: 'Explorou Implicação/Necessidade no SPIN.', at: (cond.spin.I.examples[0] || cond.spin.N.examples[0]).at });

    const attention = alerts
      .filter((a) => a.triggered)
      .map((a) => ({ text: `${a.code} — ${a.name}: ${a.message}`, at: a.at }));
    if (pct != null && pct > 65) attention.push({ text: `Consultor falou ${pct}% do tempo: risco de monólogo.`, at: null });
    if (habits.length && habits[0].count >= 10) attention.push({ text: `Vício de linguagem frequente: '${habits[0].expression}' (${habits[0].count}×).`, at: habits[0].example && habits[0].example.at });

    const improvements = weak.map((s) => ({
      text: `${s.id}. ${s.name}: ${model.stages.find((x) => x.id === s.id).rubric[2]}`,
      at: s.review_at,
    }));
    const SPIN_TIPS = {
      S: 'faça perguntas de contexto (moradia, renda, momento de vida).',
      P: 'pergunte sobre dores e dificuldades que impedem o objetivo.',
      I: 'explore as consequências de não resolver (custo do aluguel, tempo perdido).',
      N: 'leve o cliente a verbalizar o valor da solução para ele.',
    };
    for (const [key, v] of Object.entries(cond.spin)) {
      if (v.count <= 1) improvements.push({ text: `SPIN — ${v.label}: pouco explorado (${v.count} menção). Dica: ${SPIN_TIPS[key]}`, at: null });
    }
    const BANT_TIPS = {
      budget: 'confirme quanto o cliente pode investir por mês e se há reserva para lance.',
      authority: 'confirme quem decide junto (cônjuge, sócio) e convide para a próxima reunião.',
      need: 'aprofunde a necessidade e o objetivo concreto do cliente.',
      timeline: 'pergunte em quanto tempo o cliente quer realizar o objetivo.',
    };
    for (const [key, b] of Object.entries(bantResult)) {
      if (b.status !== 'identificado') improvements.push({ text: `BANT — ${b.label}: ${b.status === 'parcial' ? 'parcial' : 'não qualificado'}; ${BANT_TIPS[key]}`, at: (b.evidence[0] && b.evidence[0].at) ?? null });
    }

    const doneTxt = `${cond.doneCount} de ${cond.total} etapas identificadas`;
    const triggeredCount = alerts.filter((a) => a.triggered).length;
    const summary =
      `Reunião ${model.code} de ${formatDuration(o.durationSec || cond.elapsedSec)}` +
      (o.consultantName ? ` conduzida por ${o.consultantName}` : '') +
      `. ${doneTxt}; nota estimada ${finalScore.toFixed(2).replace('.', ',')} (${band.label}). ` +
      (pct != null ? `O consultor falou ${pct}% do tempo. ` : '') +
      (triggeredCount ? `${triggeredCount} alerta(s) crítico(s) acionado(s). ` : 'Nenhum alerta crítico acionado. ') +
      band.diagnosis;

    const spinOut = {};
    for (const [key, v] of Object.entries(cond.spin)) {
      spinOut[key] = {
        label: v.label,
        count: v.count,
        score: Math.min(10, v.count * 2),
        comment: v.count ? `${v.count} pergunta(s)/menção(ões) identificada(s).` : 'Não identificado.',
        examples: v.examples.map((ex) => ({ at: ex.at, quote: ex.text })),
      };
    }

    return {
      version: 1,
      source: 'heuristic',
      model_id: model.id,
      consultant: o.consultantName || '',
      audit: {
        stages,
        alerts,
        final_score: finalScore,
        classification: band.label,
        diagnosis: band.diagnosis,
        coaching_action: band.action,
        color: band.color,
      },
      insights: {
        executive_summary: summary,
        positives,
        attention,
        improvements,
        spin: Object.assign(spinOut, {
          overall_comment:
            cond.spin.S.count && !cond.spin.I.count
              ? 'Ficou nas perguntas de Situação; aprofunde Implicação e Necessidade.'
              : 'Distribuição estimada pelas palavras-chave das perguntas do consultor.',
        }),
        bant: bantResult,
        language_habits: habits,
        keywords: { consultant: kw.consultant, lead: kw.lead, consultant_themes: [], lead_themes: [] },
        action_plan: plan,
      },
      metrics: met,
      conduction: { doneCount: cond.doneCount, total: cond.total, talk: cond.talk },
    };
  }

  const api = {
    LANGUAGE_HABITS,
    languageHabits,
    keywords,
    bant,
    actionPlan,
    metrics,
    buildHeuristicAnalysis,
  };
  MS.insights = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
