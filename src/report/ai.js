/**
 * MeetScore — auditoria e insights com a API da Anthropic (Claude).
 *
 * Usa o SDK oficial (vendor/anthropic-sdk.mjs) direto do navegador com a chave
 * do próprio usuário. A IA devolve uma saída ESTRUTURADA (schema zod): nota
 * 0–10 por etapa com justificativa, evidências e timestamp, alertas e os
 * insights 0–8. A Nota Final (Σ nota × peso) e a classificação são calculadas
 * localmente, exatamente pelas regras das planilhas.
 */
import { Anthropic, betaZodOutputFormat, z } from '../../vendor/anthropic-sdk.mjs';

export const AI_MODEL = 'claude-opus-5-5';

const { auditModels, utils } = globalThis.MeetScore;

function createClient(apiKey) {
  return new Anthropic({
    apiKey,
    // Extensão do próprio usuário com a chave dele: chamada direta do navegador.
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
    timeout: 15 * 60 * 1000,
  });
}

export function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Chave da API inválida (401). Confira a chave nas Opções.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Esta chave não tem permissão para usar o modelo (403).';
  if (err instanceof Anthropic.RateLimitError) return 'Limite de uso da API atingido (429). Tente de novo em instantes.';
  if (err instanceof Anthropic.APIUserAbortError) return 'Análise cancelada.';
  if (err instanceof Anthropic.APIConnectionError) return 'Sem conexão com a API da Anthropic. Verifique a internet.';
  if (err instanceof Anthropic.APIError) return `Erro da API (${err.status || '?'}): ${err.message}`;
  return String((err && err.message) || err);
}

export async function testConnection(apiKey) {
  try {
    const info = await createClient(apiKey).models.retrieve(AI_MODEL);
    return { ok: true, model: info.display_name || info.id };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

// ------------------------------------------------------------------- schema

const Evidence = z.object({
  timestamp: z.string().describe('Tempo decorrido HH:MM:SS da fala citada, copiado da transcrição.'),
  quote: z.string().describe('Trecho literal da transcrição (até ~200 caracteres).'),
});
const Point = z.object({
  text: z.string(),
  timestamp: z.string().describe('HH:MM:SS do momento relacionado, ou string vazia.'),
});
const SpinItem = z.object({
  score: z.number().describe('Nota inteira de 0 a 10 para esta dimensão.'),
  comment: z.string(),
  examples: z.array(Evidence),
});
const BantItem = z.object({
  status: z.enum(['identificado', 'parcial', 'nao_identificado']),
  detail: z.string(),
  timestamp: z.string().describe('HH:MM:SS da evidência principal, ou string vazia.'),
});

const AnalysisSchema = z.object({
  stages: z.array(
    z.object({
      stage_id: z.string().describe('Id da etapa exatamente como no modelo (ex.: "1.1", "2").'),
      score: z.number().describe('Nota inteira de 0 a 10 conforme a rubrica.'),
      justification: z.string().describe('Por que a nota: o que foi feito, o que faltou, qual faixa da rubrica.'),
      evidence: z.array(Evidence),
      review_timestamp: z.string().describe('HH:MM:SS onde o gestor deve começar a revisão da etapa, ou string vazia se ausente.'),
    })
  ),
  alerts: z.array(
    z.object({
      code: z.string().describe('Código do alerta, ex.: "ALERTA 01".'),
      triggered: z.boolean(),
      timestamp: z.string().describe('HH:MM:SS do gatilho, ou string vazia.'),
      evidence: z.string().describe('Trecho literal que comprova, ou string vazia.'),
      explanation: z.string(),
    })
  ),
  executive_summary: z.string().describe('Resumo executivo em 4 a 6 frases.'),
  positives: z.array(Point),
  attention: z.array(Point),
  improvements: z.array(Point),
  spin: z.object({
    situation: SpinItem,
    problem: SpinItem,
    implication: SpinItem,
    need: SpinItem,
    overall_comment: z.string(),
  }),
  bant: z.object({ budget: BantItem, authority: BantItem, need: BantItem, timeline: BantItem }),
  language_habits: z.array(
    z.object({
      expression: z.string(),
      count: z.number().describe('Ocorrências aproximadas na fala do consultor.'),
      example: z.string(),
      correction: z.string().describe('Como corrigir, com uma alternativa concreta.'),
    })
  ),
  keywords: z.object({
    consultant: z.array(z.string()).describe('Temas/palavras-chave mais relevantes usados pelo consultor.'),
    lead: z.array(z.string()).describe('Temas/palavras-chave mais relevantes trazidos pelo cliente.'),
  }),
  action_plan: z.array(
    z.object({
      action: z.string(),
      owner: z.string().describe('Quem ficou responsável (nome ou "Consultor"/"Cliente").'),
      deadline: z.string().describe('Prazo combinado, ou string vazia.'),
      timestamp: z.string().describe('HH:MM:SS em que foi combinado, ou string vazia.'),
    })
  ),
});

// ------------------------------------------------------------------- prompt

function rubricText(model) {
  const bands = auditModels.BAND_LABELS;
  const stages = model.stages
    .map((s) => {
      const lines = s.rubric.map((r, i) => `    - Nota ${bands[i].range} (${bands[i].label}): ${r}`).join('\n');
      return `  • Etapa ${s.id} — ${s.name} (peso ${Math.round(s.weight * 100)}%)\n${lines}`;
    })
    .join('\n');
  const alerts = model.alerts
    .map((a) => `  • ${a.code} — ${a.name}\n    Gatilho: ${a.trigger}\n    Impacto: ${a.impact}`)
    .join('\n');
  const classes = model.bands
    .map((b, i) => {
      const max = i === 0 ? '10,00' : (model.bands[i - 1].min - 0.01).toFixed(2).replace('.', ',');
      return `  • ${b.min.toFixed(2).replace('.', ',')} a ${max}: ${b.label} — ${b.diagnosis}`;
    })
    .join('\n');
  return `${model.fullName}\n${model.subtitle}\n\nETAPAS (na ordem em que devem acontecer):\n${stages}\n\nREGRAS DE OURO (ALERTAS CRÍTICOS):\n${alerts}\n\nNOTA FINAL (NF) = Σ (nota da etapa × peso), de 0,00 a 10,00. Faixas:\n${classes}`;
}

function buildSystem(model) {
  return [
    'Você é um auditor sênior de qualidade comercial especializado em vendas consultivas de consórcio no Brasil.',
    'Sua tarefa é auditar a transcrição de uma reunião comercial seguindo ESTRITAMENTE o modelo abaixo e gerar os insights pedidos.',
    '',
    rubricText(model),
    '',
    'COMO AVALIAR:',
    '- Dê uma nota inteira de 0 a 10 para CADA etapa do modelo, na ordem, usando a faixa da rubrica que melhor descreve o que aconteceu.',
    '- Etapa não realizada: nota de 0 a 3. Não premie intenção: avalie o que de fato foi dito.',
    '- Justifique cada nota citando o que foi feito e o que faltou para a faixa seguinte.',
    '- Evidências: copie trechos LITERAIS da transcrição com o tempo [HH:MM:SS] exatamente como aparece nela. Nunca invente falas ou horários.',
    '- review_timestamp: o tempo em que o gestor deve começar a ouvir/revisar a etapa.',
    '- Avalie TODOS os alertas do modelo (triggered true/false). Quando um alerta disparar, aplique o impacto descrito às notas das etapas afetadas.',
    '- Considere a ordem das etapas: etapas fora de ordem (ex.: valores antes do diagnóstico) devem ser penalizadas conforme a rubrica.',
    '- A transcrição vem de legendas automáticas: ignore erros de reconhecimento de fala e pontuação.',
    '',
    'INSIGHTS:',
    '- executive_summary: visão geral objetiva da reunião (contexto do cliente, condução, resultado e próximos passos).',
    '- positives / attention / improvements: itens curtos e específicos, com o tempo relacionado quando houver.',
    '- spin: avalie as perguntas do consultor em Situação, Problema, Implicação e Necessidade de solução.',
    '- bant: Budget, Authority, Need e Timeline do cliente — o que foi qualificado.',
    '- language_habits: vícios de linguagem e muletas do CONSULTOR (ex.: "né", "tipo", gerundismo, diminutivos), com correção concreta. Use as contagens locais fornecidas como referência.',
    '- keywords: temas e palavras-chave mais relevantes de cada lado (consultor e cliente).',
    '- action_plan: acordos e próximos passos combinados, com responsável e prazo.',
    '',
    'Escreva tudo em português do Brasil, em tom profissional e construtivo, voltado para coaching do consultor.',
  ].join('\n');
}

function buildUser(ctx) {
  const lines = ctx.entries.map((e) => {
    const role = ctx.isConsultant(e.speaker) ? 'Consultor' : 'Cliente';
    return `[${utils.formatDuration(e.at)}] ${e.speaker} (${role}): ${e.text}`;
  });
  const habits = ctx.local.language_habits.map((h) => `${h.expression}: ${h.count}`).join('; ') || 'nenhum';
  const talk = ctx.local.talk && ctx.local.talk.consultantPct != null ? `${ctx.local.talk.consultantPct}% do tempo de fala` : 'não identificado';
  return [
    `Reunião: ${ctx.title}`,
    `Data: ${ctx.date} — duração ${utils.formatDuration(ctx.durationSec)}`,
    `Modelo de auditoria: ${ctx.model.fullName}`,
    `Consultor avaliado: ${ctx.consultant || 'não identificado (deduza pelo contexto)'}`,
    `Participantes: ${ctx.participants.join(', ')}`,
    `Métricas locais — consultor falou ${talk}; vícios contados: ${habits}.`,
    ctx.notes ? `\nAnotações do consultor durante a reunião:\n${ctx.notes}` : '',
    '\nTRANSCRIÇÃO:',
    lines.join('\n'),
  ].join('\n');
}

// ------------------------------------------------------------- conversão

function parseTs(value) {
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(String(value || '').trim().replace(/^\[|\]$/g, ''));
  if (!m) return null;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const clampScore = (n) => Math.max(0, Math.min(10, Math.round(Number(n) || 0)));

/** Converte a saída da IA no formato canônico de análise (o mesmo da heurística). */
export function toAnalysis(parsed, model, ctx, aiModelUsed) {
  const stages = model.stages.map((stage) => {
    const s = parsed.stages.find((x) => String(x.stage_id).trim() === stage.id) || null;
    const score = s ? clampScore(s.score) : 0;
    return {
      id: stage.id,
      name: stage.name,
      weight: stage.weight,
      score,
      weighted: Math.round(score * stage.weight * 100) / 100,
      justification: s ? s.justification : 'A IA não avaliou esta etapa.',
      evidence: s ? s.evidence.map((e) => ({ at: parseTs(e.timestamp), quote: e.quote })) : [],
      review_at: s ? parseTs(s.review_timestamp) : null,
    };
  });
  const finalScore = auditModels.computeFinalScore(model, Object.fromEntries(stages.map((s) => [s.id, s.score])));
  const band = auditModels.classify(model, finalScore);
  const alerts = model.alerts.map((def) => {
    const a = parsed.alerts.find((x) => String(x.code).toUpperCase().replace(/\s+/g, ' ').trim() === def.code);
    return {
      code: def.code,
      name: def.name,
      level: def.level,
      triggered: !!(a && a.triggered),
      at: a ? parseTs(a.timestamp) : null,
      evidence: a ? a.evidence : '',
      message: a ? a.explanation : '',
    };
  });
  const point = (p) => ({ text: p.text, at: parseTs(p.timestamp) });
  const spinItem = (label, s) => ({
    label,
    score: clampScore(s.score),
    comment: s.comment,
    examples: s.examples.map((e) => ({ at: parseTs(e.timestamp), quote: e.quote })),
  });
  const bantItem = (label, b) => ({ label, status: b.status, detail: b.detail, evidence: [], at: parseTs(b.timestamp) });
  const localKw = ctx.local.keywords;

  return {
    version: 1,
    source: 'ai',
    ai_model: aiModelUsed || AI_MODEL,
    model_id: model.id,
    consultant: ctx.consultant,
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
      executive_summary: parsed.executive_summary,
      positives: parsed.positives.map(point),
      attention: parsed.attention.map(point),
      improvements: parsed.improvements.map(point),
      spin: {
        S: spinItem('Situação', parsed.spin.situation),
        P: spinItem('Problema', parsed.spin.problem),
        I: spinItem('Implicação', parsed.spin.implication),
        N: spinItem('Necessidade', parsed.spin.need),
        overall_comment: parsed.spin.overall_comment,
      },
      bant: {
        budget: bantItem('Budget (Orçamento)', parsed.bant.budget),
        authority: bantItem('Authority (Autoridade)', parsed.bant.authority),
        need: bantItem('Need (Necessidade)', parsed.bant.need),
        timeline: bantItem('Timeline (Prazo)', parsed.bant.timeline),
      },
      language_habits: parsed.language_habits.map((h) => ({
        expression: h.expression,
        count: Math.max(0, Math.round(Number(h.count) || 0)),
        example: h.example ? { at: null, quote: h.example } : null,
        correction: h.correction,
      })),
      keywords: {
        consultant: localKw.consultant,
        lead: localKw.lead,
        consultant_themes: parsed.keywords.consultant,
        lead_themes: parsed.keywords.lead,
      },
      action_plan: parsed.action_plan.map((p) => ({ action: p.action, owner: p.owner, deadline: p.deadline, at: parseTs(p.timestamp) })),
    },
    metrics: ctx.local.metrics,
    conduction: ctx.local.conduction,
  };
}

/**
 * Executa a auditoria completa com a IA.
 * @param {object} ctx { apiKey, effort, model, title, date, durationSec, consultant, participants,
 *   entries:[{speaker, at, text}], isConsultant, notes, local:{language_habits, talk, keywords, metrics, conduction} }
 * @param {{onProgress?: (info:{chars:number})=>void, signal?: AbortSignal}} [opts]
 */
export async function runAiAnalysis(ctx, opts) {
  const o = opts || {};
  const client = createClient(ctx.apiKey);
  const stream = client.beta.messages.stream(
    {
      model: AI_MODEL,
      max_tokens: 32000,
      // Se o modelo recusar por política, a API refaz o pedido no modelo de fallback recomendado.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: ctx.effort || 'high', format: betaZodOutputFormat(AnalysisSchema) },
      system: buildSystem(ctx.model),
      messages: [{ role: 'user', content: buildUser(ctx) }],
    },
    { signal: o.signal }
  );
  let chars = 0;
  stream.on('text', (delta) => {
    chars += delta.length;
    if (o.onProgress) o.onProgress({ chars });
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') {
    throw new Error('A IA recusou analisar esta transcrição. Use a avaliação automática.');
  }
  if (message.stop_reason === 'max_tokens') {
    throw new Error('A resposta da IA foi cortada por tamanho. Tente a profundidade "Equilibrada" nas Opções.');
  }
  if (!message.parsed_output) throw new Error('A IA não devolveu uma análise válida. Tente novamente.');
  return toAnalysis(message.parsed_output, ctx.model, ctx, message.model);
}

export const _test = { buildSystem, buildUser, parseTs, AnalysisSchema };
