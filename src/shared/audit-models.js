/**
 * MeetScore — modelos de auditoria V1 (Discovery) e V2 (Fechamento) de consórcio.
 *
 * Conteúdo transcrito das planilhas "Auditoria_V1_Discovery_Consorcio" e
 * "Auditoria_V2_Fechamento_Consorcio": etapas na ordem, pesos, rubrica de
 * 4 faixas (0–3, 4–6, 7–8, 9–10), alertas críticos ("Regras de Ouro") e faixas
 * de classificação da Nota Final (NF = Σ nota × peso, escala 0–10).
 *
 * Os campos `strong`, `weak`, `parts` e `objection` são heurísticas de
 * detecção AO VIVO (painel "Condução"). Os padrões são escritos sem acentos e em
 * minúsculas, pois são aplicados ao texto normalizado por `foldText()`.
 * A avaliação final usa a IA (quando configurada) e a rubrica completa.
 */
(function (root) {
  'use strict';

  const MS = (root.MeetScore = root.MeetScore || {});

  const BAND_LABELS = [
    { range: '0–3', label: 'Crítico / Ausente' },
    { range: '4–6', label: 'Básico / Mecânico' },
    { range: '7–8', label: 'Bom / Consistente' },
    { range: '9–10', label: 'Excelente / Referência' },
  ];

  const GREETINGS = [
    'tudo bem', 'tudo bom', 'tudo certo', 'como (voce )?(esta|vai)', 'prazer', 'bom dia', 'boa tarde',
    'boa noite', 'como foi (o |seu |sua )?(dia|final de semana|fim de semana|semana)',
  ];
  const TIME_ALIGN = [
    '\\d+ minutos', 'meia hora', 'uma hora', 'quanto tempo', 'tempo (que|da|de|pra|para)', 'temos (ate|uns|cerca)',
    'tem (uns|ate|cerca)', 'horario', 'ate as \\d+', 'tempo disponivel',
  ];

  /** Promessa de contemplação (compliance) — vale para V1 e V2. */
  const CONTEMPLATION_PROMISE = [
    'contemplac(ao|oes) (garantida|certa|imediata|rapida)',
    'garant\\w* (a |sua |que )?(voce )?(contempla|vai ser contemplad|sai (no|na))',
    '(voce vai|vai|com certeza) (ser )?contemplad\\w* (no|na|em|ja|logo|rapid|primeiro|primeira|proxim)',
    'contemplad[oa]s? (no|na) (primeiro|primeira|segundo|segunda|proximo|proxima) (mes|assembleia)',
    'sai (no|na) (primeiro|primeira|proximo|proxima) (mes|assembleia)',
    '100 ?(%|por cento) (garantid|de chance)',
    'certeza (que|de que) (voce )?(vai )?(ser )?contempl',
  ];

  const MODELS = {
    v1: {
      id: 'v1',
      code: 'V1',
      name: 'V1 — Discovery',
      fullName: 'Modelo de Auditoria — V1 (Discovery | Consórcio)',
      subtitle: 'Matriz de Avaliação de Condução Consultiva',
      expectedMinutes: 45,
      stages: [
        {
          id: '1.1', name: 'Rapport', weight: 0.05, who: 'any', windowMin: 10,
          rubric: [
            'Inicia frio, direto no interrogatório ou perde tempo excessivo com assunto desconectado.',
            "Faz quebra-gelo superficial ('tudo bem?'), sem gerar conexão real com o cliente.",
            'Cria empatia usando contexto do cliente e faz boa transição para o início formal da reunião.',
            'Gera conexão genuína e confiança logo nos primeiros minutos, adaptando tom e energia ao perfil do cliente.',
          ],
          strong: GREETINGS,
          weak: ['familia', 'final de semana', 'fim de semana', 'cidade', 'feriado', 'viagem', 'filhos?'],
        },
        {
          id: '1.2', name: 'ACE (Agradecimento, Controle de Tempo, Explicação)', short: 'ACE', weight: 0.1,
          who: 'consultant',
          rubric: [
            'Pula a abertura estruturada; não agradece, não alinha tempo e não explica como a call funcionará.',
            'Faz apenas 1 ou 2 letras do ACE de forma rápida/mecânica, sem validar o acordo com o cliente.',
            'Executa Agradecimento, Controle de Tempo e Explicação da agenda com clareza.',
            "Executa o ACE completo com autoridade consultiva, define duração, etapas da V1 e obtém o 'sim' explícito do cliente.",
          ],
          minParts: 2,
          parts: {
            A: { label: 'Agradecimento', patterns: ['obrigad', 'agradec', 'grat[oa]'] },
            C: { label: 'Controle de tempo', patterns: TIME_ALIGN },
            E: {
              label: 'Explicação',
              patterns: [
                'como (vai|vamos|a gente vai) (funcionar|conduzir|fazer)', 'vou (te )?explicar como', 'pauta',
                'agenda (de hoje|da reuniao|da nossa)', 'primeiro (vou|eu|a gente)', 'etapas', 'roteiro',
                'objetivo (da|dessa|desta|de hoje)', 'a ideia (e|da|de hoje)',
              ],
            },
          },
        },
        {
          id: '2', name: 'Discovery (Aplicação do SPIN Selling)', short: 'Discovery (SPIN)', weight: 0.2,
          who: 'consultant',
          rubric: [
            'Não investiga; pula direto para oferta/produto sem fazer perguntas de diagnóstico.',
            'Faz apenas perguntas de Situação (dados básicos), sem explorar Problemas, Implicações ou Necessidades.',
            'Aplica Situação e Problema, identificando dores e objetivos reais do cliente.',
            'Domina o SPIN completo: faz o cliente sentir a Implicação de não agir e verbalizar a Necessidade de Solução antes do pitch.',
          ],
          minParts: 2,
          parts: {
            S: {
              label: 'Situação',
              patterns: [
                'hoje (voce|vc)', 'atualmente', 'voce (trabalha|mora|tem|ja tem|possui|paga)',
                'qual (e )?(a )?sua (renda|profissao|idade)', 'quanto (voce )?(ganha|paga)',
                'me (conta|fala) (um pouco )?(sobre|de|da|do)', 'como (e|funciona) (hoje|a sua|o seu)', 'aluguel',
              ],
            },
            P: {
              label: 'Problema',
              patterns: [
                'dificuldade', 'problema', 'incomoda', 'desafio', 'preocupa', 'o que (te )?impede', 'frustra',
                'insatisf', 'por que (ainda )?nao',
              ],
            },
            I: {
              label: 'Implicação',
              patterns: [
                'se (voce )?(nao|continuar)', 'o que acontece (se|caso)', 'impacto', 'consequencia',
                'quanto (isso )?(te )?custa', 'quanto (voce )?(ja )?(perdeu|pagou|gastou)', 'daqui a \\d+ anos',
                'longo prazo',
              ],
            },
            N: {
              label: 'Necessidade',
              patterns: [
                'seria importante', 'o que mudaria', 'como seria se', 'faria diferenca', 'ajudaria',
                'qual (e )?(o )?(seu|teu) objetivo', 'o que (voce )?(espera|busca|quer conquistar)', 'sonho',
                'realizar',
              ],
            },
          },
        },
        {
          id: '3', name: 'Posicionamento Institucional', weight: 0.1, who: 'consultant',
          rubric: [
            'Não apresenta a empresa ou fala de forma insegura e genérica.',
            "Recita institucional decorado ('script robótico'), sem conectar com o que ouviu no Discovery.",
            'Apresenta a empresa com segurança, destacando solidez, números e autoridade no mercado.',
            "Posiciona a empresa como a 'estrela'/referência ideal para resolver exatamente a necessidade levantada no SPIN.",
          ],
          strong: [
            'nossa empresa', 'anos de mercado', 'anos de historia', 'banco central', 'somos (a|uma|o|um) ',
            'referencia (no|em|de)', 'lider(es)? (de|no|em) ', 'administradora', 'fundad[ao]', 'milhoes de clientes',
            'bilh', 'premiad', 'premio',
          ],
          weak: ['credibilidade', 'solidez', 'seguranca', 'clientes', 'escritorio', 'unidades', 'parceir'],
        },
        {
          id: '4', name: 'Nossa Metodologia', weight: 0.1, who: 'consultant',
          rubric: [
            'Não explica como a empresa trabalha ou como o cliente será acompanhado.',
            "Menciona o atendimento de forma vaga ('a gente te ajuda em tudo'), sem mostrar etapas claras.",
            'Explica o método de trabalho da empresa, diferenciando de vendedores comuns de balcão.',
            'Apresenta a metodologia como um diferencial estratégico claro, gerando segurança de que o cliente terá acompanhamento ponta a ponta.',
          ],
          strong: [
            'metodologia', 'nosso metodo', 'nosso processo', 'como (a gente|nos) trabalh', 'ponta a ponta',
            'acompanhamento', 'acompanhar (voce|voces|todo|de perto)', 'consultoria',
          ],
          weak: ['passo a passo', 'diferente (de|dos)', 'vendedor', 'planejamento', 'estrategia', 'etapa'],
        },
        {
          id: '5', name: 'Soluções e Categorias', weight: 0.05, who: 'consultant',
          rubric: [
            'Apresenta um produto único de forma engessada ou confunde o cliente com excesso de termos técnicos.',
            'Lista categorias superficialmente, sem explicar por que existem diferentes caminhos.',
            'Apresenta o portfólio/categorias com clareza, mostrando onde o cliente se encaixa.',
            'Conecta as categorias de solução diretamente ao objetivo patrimonial/pessoal mapeado no Discovery.',
          ],
          strong: [
            'categoria', 'tipos de consorcio', 'consorcio (de|para) (imove|auto|veicul|carro|moto|pesado|caminh|servic)',
            'portfolio', 'segmentos? (de|que)', 'linhas? de credito',
          ],
          weak: ['imove(l|is)', 'automove', 'veiculo', 'pesados', 'servicos', 'carro', 'moto'],
        },
        {
          id: '6', name: 'Formas de Aquisição', weight: 0.1, who: 'consultant',
          rubric: [
            'Não compara alternativas; parte direto para o consórcio como única opção sem provar lógica financeira.',
            'Cita financiamento ou compra à vista de forma superficial, sem mostrar o impacto de juros/descapitalização.',
            'Compara claramente compra à vista, financiamento e compra programada/consórcio com prós e contras.',
            'Constrói uma comparação lógica irrefutável (custo efetivo, preservação de caixa, alavancagem) fazendo o cliente concluir qual é a melhor via.',
          ],
          strong: ['a vista', 'financiamento', 'financiar', 'compra programada', 'descapitaliz', 'custo efetivo', 'alavanc'],
          weak: ['juros', 'entrada', 'poupar', 'guardar dinheiro', 'investir', 'caixa'],
        },
        {
          id: '7', name: 'Estratégias de Contemplações', short: 'Contemplações', weight: 0.1, who: 'consultant',
          rubric: [
            'Não explica como contempla ou promete contemplação rápida/garantida (erro grave de compliance).',
            'Explica sorteio e lance de forma técnica e rasa, sem mostrar inteligência estratégica.',
            'Explica sorteio, lance livre, lance fixo e embutido com transparência e segurança.',
            'Apresenta estratégias inteligentes de contemplação alinhadas ao prazo e fluxo de caixa do cliente, mantendo 100% de ética e transparência.',
          ],
          strong: ['sorteio', 'lance', 'regras? de contemplac'],
          weak: ['contemplac', 'contemplad', 'assembleia', 'ofertar'],
        },
        {
          id: '8', name: 'Formas de Utilização do Crédito', short: 'Utilização do Crédito', weight: 0.05,
          who: 'consultant',
          rubric: [
            'Não menciona como o crédito pode ser usado após a contemplação.',
            "Menciona apenas o uso óbvio (ex.: 'comprar o carro ou imóvel'), sem mostrar flexibilidade.",
            'Explica as possibilidades de uso (aquisição, quitação, construção, investimento/renda).',
            'Amplia a visão do cliente mostrando poder de compra à vista, poder de negociação e flexibilidade patrimonial com a carta contemplada.',
          ],
          strong: [
            'carta de credito', '(usar|utilizar|uso d[oe]) (o |a )?credito', 'quit(ar|acao)', 'poder de compra',
            'poder de negociacao', 'construcao', 'construir', 'reforma',
          ],
          weak: ['investimento', 'renda', 'aluguel', 'negociar', 'flexib'],
        },
        {
          id: '9', name: 'Simulação do Plano', short: 'Simulação', weight: 0.1, who: 'consultant',
          rubric: [
            'Apresenta tabela/simulação cedo demais (antes das etapas 2 a 8) ou joga valores soltos sem contexto.',
            'Mostra valores de crédito e parcela, mas de forma fria, sem conectar com a capacidade de pagamento.',
            'Apresenta a simulação no momento certo, explicando crédito, prazo, parcela e composição do plano.',
            'Apresenta a simulação como consequência natural de tudo que foi construído, validando conforto de parcela e aderência ao objetivo.',
          ],
          strong: [
            'simulac', 'simular', 'valor da parcela', 'parcelas? de r', 'credito de r', 'r\\$ ?\\d',
            '\\d+ (mil )?reais (por mes|mensa)', 'taxa de administracao',
          ],
          weak: ['parcela', 'prazo', 'meses', 'credito', 'mil reais', 'por mes'],
        },
        {
          id: '10', name: 'Finalização da V1 (Próximos Passos)', short: 'Próximos Passos', weight: 0.05,
          who: 'consultant',
          rubric: [
            "Encerra sem compromisso ('depois a gente fala' / 'pensa e me avisa').",
            'Deixa próximo passo vago ou sem data/hora definida para retorno (V2).',
            'Define claramente o próximo passo (envio de proposta formal, análise de crédito ou agendamento da V2).',
            'Garante compromisso mútuo com data e hora marcadas na agenda para a V2/fechamento, recapitulando os ganhos da reunião.',
          ],
          strong: [
            'proximo passo', 'proxima reuniao', 'proxima conversa', 'agendar', 'vamos marcar', 'marcamos',
            'te (envio|mando) a proposta', 'analise de credito',
          ],
          weak: ['amanha', 'semana que vem', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'agenda', 'retorno', 'proposta'],
        },
      ],
      alerts: [
        {
          code: 'ALERTA 01', name: 'Inversão de Ordem (Queima de Largada)', level: 'critical',
          trigger: 'O colaborador apresentou valores de parcela ou simulação (Etapa 9) antes de concluir o Discovery SPIN (Etapa 2) e Formas de Aquisição (Etapa 6).',
          impact: 'Penaliza as notas das etapas 2 e 9; gera objeção precoce de preço antes da construção de valor.',
          tip: 'Volte ao Discovery: explore Problema/Implicação e compare as formas de aquisição antes de falar de parcela.',
          penalize: { '2': 2, '9': 3 },
        },
        {
          code: 'ALERTA 02', name: 'Desequilíbrio do ACE / Tempo', level: 'warning',
          trigger: 'Gastou mais de 25% do tempo total no Rapport (1.1) e atropelou as etapas 7, 8, 9 e 10 nos minutos finais.',
          impact: 'Compromete a explicação de contemplação e deixa o agendamento da V2 solto.',
          tip: 'Feche o rapport e execute o ACE: agradeça, alinhe o tempo e explique as etapas da reunião.',
          penalize: { '1.2': 2 },
        },
        {
          code: 'ALERTA 03', name: 'Risco de Compliance (Promessa de Contemplação)', level: 'critical',
          trigger: 'Qualquer promessa de prazo garantido para contemplação por sorteio ou lance na Etapa 7.',
          impact: 'Flag vermelha imediata para o líder; risco regulatório e de cancelamento futuro.',
          tip: 'Corrija na hora: contemplação depende de sorteio/lance e nunca tem prazo garantido.',
          cap: { '7': 2 },
        },
      ],
      bands: [
        {
          min: 9, label: 'V1 Padrão Ouro', color: '#1e8e3e',
          diagnosis: 'Seguiu toda a espinha dorsal, armou o cenário com SPIN, posicionou a marca e levou o cliente maduro para a V2.',
          action: 'Salvar trecho na biblioteca de boas práticas e usar como modelo em roleplays.',
        },
        {
          min: 7.5, label: 'V1 Consistente', color: '#1a73e8',
          diagnosis: 'Boa condução geral; pequenos ajustes de profundidade no SPIN ou na transição entre etapas.',
          action: 'Feedback pontual para aprofundar perguntas de Implicação e Necessidade.',
        },
        {
          min: 5, label: 'V1 Mecânica / Apressada', color: '#e37400',
          diagnosis: 'Pulou etapas de construção de valor (Metodologia ou Formas de Aquisição) e foi cedo demais para a simulação.',
          action: 'Treinar em roleplay a sequência das etapas 2 a 8 antes de abrir qualquer tabela.',
        },
        {
          min: 0, label: 'V1 Desestruturada', color: '#d93025',
          diagnosis: "Atuou como 'tirador de pedido/cotador de parcela' sem condução consultiva.",
          action: 'Feedback imediato com o líder + reestruturação completa da abertura ACE e SPIN.',
        },
      ],
    },

    v2: {
      id: 'v2',
      code: 'V2',
      name: 'V2 — Fechamento',
      fullName: 'Modelo de Auditoria — V2 (Fechamento | Consórcio)',
      subtitle: 'Matriz de Avaliação de Proposta, Contorno de Objeções e Fechamento',
      expectedMinutes: 40,
      stages: [
        {
          id: '1.1', name: 'Rapport de Reconexão', short: 'Rapport', weight: 0.05, who: 'any', windowMin: 10,
          rubric: [
            "Entra direto cobrando decisão ('e aí, vamos fechar?') ou perde 20 minutos em conversa paralela.",
            'Faz cumprimento rápido e genérico, sem resgatar o clima de parceria da V1.',
            'Retoma a conexão de forma leve, usando algum gancho pessoal ou de negócio da V1.',
            'Gera segurança imediata, demonstra que se preparou para o cliente e cria ambiente propício para decisão.',
          ],
          strong: GREETINGS.concat(['da ultima vez', 'desde a (ultima|nossa)']),
          weak: ['familia', 'semana', 'viagem', 'lembr'],
        },
        {
          id: '1.2', name: 'ACE de Fechamento', short: 'ACE', weight: 0.1, who: 'consultant',
          rubric: [
            'Não alinha tempo nem o propósito decisório da V2; deixa a reunião sem rumo.',
            'Faz apenas agradecimento ou explica vagamente que vai mostrar os números.',
            'Agradece o retorno, alinha o tempo da call e explica que o objetivo é validar a proposta para decisão.',
            "Executa o ACE com firmeza consultiva: valida tempo, explica as etapas da V2 e estabelece o acordo de decisão ao final ('sim ou não claro').",
          ],
          minParts: 2,
          parts: {
            A: { label: 'Agradecimento', patterns: ['obrigad', 'agradec', 'grat[oa]'] },
            C: { label: 'Controle de tempo', patterns: TIME_ALIGN },
            E: {
              label: 'Explicação / acordo de decisão',
              patterns: [
                'objetivo (de hoje|da reuniao|dessa|desta)', 'validar a proposta', 'tomar (uma|a) decisao', 'decisao',
                'ao final', 'sim ou (um )?nao', 'vou (te )?apresentar a proposta', 'etapas', 'pauta',
              ],
            },
          },
        },
        {
          id: '2', name: 'Recapitulação Estratégica da V1', short: 'Recapitulação V1', weight: 0.1, who: 'consultant',
          rubric: [
            'Pula direto para a tabela de preços sem lembrar o cliente do porquê ele está ali.',
            'Repete toda a V1 inteira (desgastando o cliente) ou cita apenas o valor do bem desejado.',
            'Relembra os objetivos, dores (SPIN) e critérios definidos na V1 antes de abrir a proposta.',
            "Faz o próprio cliente confirmar os objetivos e implicações levantados na V1 ('faz sentido que isso continua sendo prioridade?'), reativando o valor antes do preço.",
          ],
          strong: [
            'na (nossa )?(ultima|primeira) (conversa|reuniao)', 'voce (me )?(disse|falou|comentou|contou)', 'relembr',
            'recapitul', 'voce (tinha )?(mencionado|me trouxe)', 'continua sendo (uma )?prioridade',
            'seu objetivo (era|e)', 'conforme (conversamos|combinamos)',
          ],
          weak: ['objetivo', 'lembra', 'prioridade', 'faz sentido'],
        },
        {
          id: '3', name: 'Apresentação da Proposta Personalizada', short: 'Proposta', weight: 0.15, who: 'consultant',
          rubric: [
            'Mostra uma tabela genérica ou confusa, cheia de números soltos sem lógica estratégica.',
            'Lê os números da proposta (crédito, prazo, parcela), mas sem conectar ao plano do cliente.',
            'Apresenta a proposta desenhada para o perfil do cliente, explicando grupo, prazo, parcela e estratégia de lance.',
            'Apresenta a proposta como um projeto patrimonial sob medida, conectando cada detalhe (parcela, lance embutido/livre, prazo) ao objetivo do cliente.',
          ],
          strong: [
            'proposta', 'grupo', 'cota', 'desenh(ei|amos)', 'estrategia de lance', 'lance embutido', 'personaliz',
            'sob medida',
          ],
          weak: ['prazo', 'parcela', 'credito', 'meses', 'lance'],
        },
        {
          id: '4', name: 'Validação de Viabilidade e Fluxo de Caixa', short: 'Viabilidade', weight: 0.1,
          who: 'consultant',
          rubric: [
            'Ignora a capacidade real de pagamento ou força parcela fora da realidade do cliente.',
            "Pergunta apenas 'essa parcela cabe no seu bolso?' de forma superficial.",
            'Valida conforto da parcela mensal, disponibilidade de recursos para lance e impacto no orçamento.',
            'Analisa o fluxo de caixa com inteligência, demonstra como a parcela/lance se encaixa sem sufocar o cliente e neutraliza medo de comprometimento financeiro.',
          ],
          strong: [
            'cabe no (seu )?(bolso|orcamento)', 'fluxo de caixa', 'orcamento', 'confort', 'comprometer (a |sua )?renda',
            'reserva (para|de) lance', 'recursos? para (o )?lance',
          ],
          weak: ['renda', 'mensal', 'parcela', 'reserva', 'despesa'],
        },
        {
          id: '5', name: 'Segurança Jurídica, Regras e Compliance', short: 'Regras e Compliance', weight: 0.1,
          who: 'consultant',
          rubric: [
            'Omite regras importantes (taxa de administração, fundo de reserva, reajuste) ou promete contemplação.',
            'Menciona regras apenas se o cliente perguntar, de forma defensiva ou incompleta.',
            'Explica com clareza taxa, índice de correção, regras de contemplação e documentação exigida.',
            'Antecipa dúvidas técnicas com 100% de transparência, gerando blindagem contra cancelamento futuro e reforçando a credibilidade da empresa.',
          ],
          strong: [
            'taxa de administracao', 'fundo de reserva', 'reajuste', 'incc', 'ipca', 'indice de correcao',
            'correcao (anual|monetaria)', 'regulamento', 'banco central', 'contrato', 'seguro (de vida|prestamista)',
          ],
          weak: ['documento', 'documentacao', 'regra', 'transparen', 'taxa'],
        },
        {
          id: '6', name: 'Checagem de Temperatura (Termômetro)', short: 'Termômetro', weight: 0.1, who: 'consultant',
          rubric: [
            'Não pergunta o que o cliente achou; fala sem parar até o fim ou espera o cliente interromper.',
            "Faz perguntas fechadas e fracas ('gostou?', 'alguma dúvida?').",
            "Checa alinhamento após apresentar a proposta ('de 0 a 10, o quanto esse desenho atende ao que você busca?').",
            'Faz checagem cirúrgica de temperatura, isola a real barreira de decisão antes de tentar fechar e faz o cliente verbalizar o que falta para avançar.',
          ],
          strong: [
            'de (0|zero) a (10|dez)', 'o que (voce )?achou', 'como (voce )?(se sente|ve isso)', 'o que (te )?falta',
            'faz sentido (pra|para) (voce|vc)', 'atende (ao )?que voce', 'qual (e )?a sua (opiniao|percepcao)',
          ],
          weak: ['faz sentido', 'gostou', 'alguma duvida', 'duvida'],
        },
        {
          id: '7', name: 'Contorno Consultivo de Objeções', short: 'Contorno de Objeções', weight: 0.15,
          who: 'consultant',
          rubric: [
            "Entra em atrito com o cliente, dá desconto/promessa desesperada ou aceita o 'vou pensar' passivamente.",
            'Responde objeções apenas com argumentos técnicos repetitivos, sem investigar a raiz da dúvida.',
            'Escuta a objeção sem interromper, valida o ponto do cliente e responde com lógica financeira/comparação.',
            'Domina o contorno consultivo: investiga a objeção oculta (cônjuge/sócio, momento, comparação com financiamento/investimento), recontextualiza o custo de não agir e devolve segurança.',
          ],
          objection: {
            lead: [
              'vou pensar', 'preciso pensar', 'deixa eu pensar', 'vou ver', 'te dou um retorno',
              '(falar|conversar|ver) com (a |o )?(minha |meu )?(esposa|marido|socio|socia|familia|mulher|contador)',
              '(ta|esta|muito|meio) caro', 'nao (sei|tenho certeza)', 'nao (e|eh) o momento', 'agora nao',
              'financiamento (e|eh) melhor', 'prefiro (investir|financiar)', 'demora', 'nao (confio|conheco)',
            ],
            consultant: [
              'entendo', 'compreendo', 'faz (todo )?sentido', 'alem disso', 'fora isso', 'tirando isso',
              'o que (mais )?(te )?(impede|preocupa)', 'se (nao fosse|resolvermos|eu)', 'vamos (chamar|incluir)',
              'comparando', 'custo de (nao|esperar)', 'imagina',
            ],
          },
        },
        {
          id: '8', name: 'Condução para o Fechamento', short: 'Fechamento', weight: 0.1, who: 'consultant',
          rubric: [
            "Não pede o fechamento; espera o cliente tomar a iniciativa de dizer 'quero contratar'.",
            "Faz um pedido tímido ('se você quiser, podemos dar entrada hoje...').",
            'Conduz o fechamento com clareza e naturalidade, propondo a emissão da proposta/adesão na hora.',
            "Conduz o fechamento com postura de autoridade ('vamos formalizar a reserva da cota agora para pegar a assembleia deste mês?') e silencia no momento certo para o cliente decidir.",
          ],
          strong: [
            '(vamos|podemos) (formalizar|fechar|seguir|garantir|reservar)', 'reservar? (a |sua )?cota',
            'fazer a adesao', 'emitir (a )?(proposta|adesao|contrato)', 'assembleia (deste|desse) mes',
            'posso (gerar|emitir|seguir)', 'vamos nessa',
          ],
          weak: ['fechar', 'adesao', 'assinar', 'hoje'],
        },
        {
          id: '9', name: 'Formalização e Próximos Passos (Onboarding)', short: 'Onboarding', weight: 0.05,
          who: 'consultant',
          rubric: [
            'Fecha a venda (ou agenda retorno) sem explicar os próximos passos de pagamento, boleto ou assembleia.',
            'Passa instruções soltas pelo chat/WhatsApp sem confirmar entendimento.',
            'Explica claramente emissão de contrato, pagamento da primeira parcela, boas-vindas e acompanhamento de assembleia.',
            'Garante experiência impecável de pós-venda imediato: valida dados, confirma pagamento/assinatura, agenda o acompanhamento da primeira assembleia e pede indicações.',
          ],
          strong: [
            'boleto', 'primeira parcela', 'pix', 'assinatura (digital|eletronica)', 'boas[- ]vindas', 'indicac',
            'indicar alguem', 'acompanhar (a |sua )?(primeira )?assembleia',
          ],
          weak: ['pagamento', 'contrato', 'documentos', 'dados', 'e-?mail', 'whatsapp', 'assinar'],
        },
      ],
      alerts: [
        {
          code: 'ALERTA 01', name: 'V2 Repetitiva (Perda de Ritmo)', level: 'warning',
          trigger: 'Gastou mais de 30% da V2 reexplicando o que é consórcio ou repetindo todo o institucional da V1.',
          impact: 'Reduz o tempo nobre para Contorno de Objeções (Etapa 7) e Fechamento (Etapa 8).',
          tip: 'Resuma a V1 em uma frase e vá para a proposta personalizada.',
          penalize: { '2': 2 },
        },
        {
          code: 'ALERTA 02', name: "Aceitação Passiva do 'Vou Pensar'", level: 'critical',
          trigger: "Cliente disse 'vou falar com minha esposa/sócio' ou 'vou pensar' e o colaborador encerrou sem isolar a objeção nem agendar retorno com o decisor.",
          impact: 'Queda drástica na taxa de conversão; penaliza as etapas 7 e 8.',
          tip: "Isole a objeção ('além disso, existe algo que te impede?') e agende o retorno com o decisor presente.",
          penalize: { '7': 3, '8': 2 },
        },
        {
          code: 'ALERTA 03', name: 'Zero Chamada para Ação (No Ask)', level: 'critical',
          trigger: 'Apresentou proposta e tirou dúvidas, mas não fez nenhuma pergunta direta de fechamento na Etapa 8.',
          impact: 'Atuação passiva; reunião termina sem decisão nem compromisso formal.',
          tip: "Faça o pedido direto: 'vamos formalizar a reserva da cota agora?' — e silencie.",
          cap: { '8': 2 },
        },
        {
          code: 'ALERTA 04', name: 'Risco de Compliance / Churn Precoce', level: 'critical',
          trigger: 'Omissão de índices de reajuste (INCC/IPCA) ou promessa de contemplação imediata na Etapa 5.',
          impact: 'Alto risco de cancelamento na primeira parcela e problema regulatório.',
          tip: 'Explique o índice de reajuste (INCC/IPCA) e deixe claro que não há contemplação garantida.',
          cap: { '5': 3 },
        },
      ],
      bands: [
        {
          min: 9, label: 'Fechador Consultivo (Padrão Ouro)', color: '#1e8e3e',
          diagnosis: 'Reativou o valor da V1, apresentou proposta sob medida, isolou objeções com elegância e conduziu o fechamento.',
          action: 'Usar gravação como referência de fechamento para o time comercial.',
        },
        {
          min: 7.5, label: 'Fechamento Consistente', color: '#1a73e8',
          diagnosis: 'Conduziu bem a proposta e as regras; pode afiar a checagem de temperatura ou o pedido direto de fechamento.',
          action: 'Treinar perguntas de termômetro (0 a 10) e silêncio pós-pergunta de fechamento.',
        },
        {
          min: 5, label: 'Apresentador Passivo', color: '#e37400',
          diagnosis: "Explicou bem a proposta, mas travou nas objeções ou aceitou 'vou pensar' sem aprofundar.",
          action: 'Simular roleplays de contorno de objeções (cônjuge, investimento próprio, lance).',
        },
        {
          min: 0, label: 'V2 Desestruturada / Atropelada', color: '#d93025',
          diagnosis: 'Não recapitulou a V1, apresentou números sem contexto ou não conduziu para decisão.',
          action: 'Acompanhamento individual com líder antes das próximas reuniões de proposta.',
        },
      ],
      /** Padrões auxiliares dos alertas da V2. */
      extra: {
        repetition: [
          'o consorcio (e|funciona)', 'como funciona o consorcio', 'o que e (o )?consorcio', 'nossa empresa',
          'anos de mercado', 'banco central', 'administradora', 'autofinanciamento', 'grupo de pessoas',
        ],
        stall: [
          'vou pensar', 'preciso pensar', 'deixa eu pensar', 'te dou um retorno',
          '(falar|conversar|ver) com (a |o )?(minha |meu )?(esposa|marido|socio|socia|familia|mulher|contador)',
        ],
        stallResolved: [
          'alem disso', 'fora isso', 'tirando isso', 'se nao fosse', 'o que (mais )?(te )?(impede|falta)',
          '(vamos|podemos) (marcar|agendar|chamar|fazer uma)', '(chamar|incluir|trazer) (a |o )?(sua |seu )?(esposa|marido|socio|socia)',
          'que (dia|horario)', 'quando (podemos|a gente|voce)',
        ],
        readjust: ['reajuste', 'incc', 'ipca', 'indice de correcao', 'correcao (anual|monetaria)', 'corrigid'],
      },
    },
  };

  // --------------------------------------------------------------- utilitários

  /** Minúsculas, sem acentos e com espaços simples — base de toda a detecção. */
  function foldText(text) {
    return String(text == null ? '' : text)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const regexCache = new Map();
  /** Compila uma lista de padrões em uma RegExp com borda de palavra inicial. */
  function compile(patterns) {
    const key = patterns.join('\u0001');
    let re = regexCache.get(key);
    if (!re) {
      re = new RegExp(`(?:^|[^a-z0-9])(?:${patterns.map((p) => `(?:${p})`).join('|')})`, 'g');
      regexCache.set(key, re);
    }
    return re;
  }

  /** Todas as ocorrências (texto casado, sem a borda) de `patterns` em `folded`. */
  function findAll(folded, patterns) {
    if (!patterns || !patterns.length || !folded) return [];
    const re = compile(patterns);
    re.lastIndex = 0;
    const out = [];
    let m;
    while ((m = re.exec(folded))) {
      const raw = m[0].replace(/^[^a-z0-9]/, '');
      out.push({ match: raw, index: m.index + (m[0].length - raw.length) });
      if (m[0].length === 0) re.lastIndex += 1;
    }
    return out;
  }

  function getModel(id) {
    return MODELS[id] || MODELS.v1;
  }

  function stageLabel(stage) {
    return `${stage.id}. ${stage.short || stage.name}`;
  }

  /** Faixa da rubrica (0..3) correspondente a uma nota 0–10. */
  function rubricBand(score) {
    if (score >= 9) return 3;
    if (score >= 7) return 2;
    if (score >= 4) return 1;
    return 0;
  }

  /** NF = Σ (nota da etapa × peso), arredondada a 2 casas (0,00 a 10,00). */
  function computeFinalScore(model, scores) {
    let total = 0;
    for (const stage of model.stages) {
      const s = Number(scores[stage.id]);
      if (Number.isFinite(s)) total += Math.max(0, Math.min(10, s)) * stage.weight;
    }
    return Math.round(total * 100) / 100;
  }

  function classify(model, finalScore) {
    for (const band of model.bands) if (finalScore >= band.min) return band;
    return model.bands[model.bands.length - 1];
  }

  const api = {
    MODELS,
    BAND_LABELS,
    CONTEMPLATION_PROMISE,
    foldText,
    findAll,
    getModel,
    stageLabel,
    rubricBand,
    computeFinalScore,
    classify,
  };
  MS.auditModels = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
