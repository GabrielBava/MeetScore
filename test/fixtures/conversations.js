/**
 * Conversas de exemplo (pt-BR) usadas nos testes unitários e no e2e.
 * Cada linha: [quem fala ('C' = consultor, 'L' = lead), segundos desde o início, texto].
 */
const CONSULTANT = 'Carlos Vendedor';
const LEAD = 'Maria Lima';

const V1_GOOD = [
  ['C', 5, 'Boa tarde, Maria! Tudo bem com você? Como foi o seu final de semana?'],
  ['L', 15, 'Tudo ótimo, Carlos, fui para a praia com a família.'],
  ['C', 60, 'Que bom! Muito obrigado por reservar esse tempo. Temos uns 40 minutos, certo? Vou te explicar como vai funcionar a nossa conversa: primeiro eu quero entender o seu momento.'],
  ['L', 90, 'Perfeito, pode seguir.'],
  ['C', 120, 'Me conta um pouco sobre você. Hoje você mora de aluguel?'],
  ['L', 150, 'Sim, pago dois mil de aluguel e queria muito sair disso.'],
  ['C', 180, 'E qual é a maior dificuldade que te impede de comprar o imóvel hoje?'],
  ['L', 210, 'A entrada do financiamento, não tenho esse valor guardado.'],
  ['C', 240, 'E se você continuar pagando aluguel pelos próximos cinco anos, quanto isso te custa?'],
  ['L', 270, 'Uns cento e vinte mil reais jogados fora.'],
  ['C', 300, 'Qual é o seu objetivo para a família? O que mudaria se vocês tivessem a casa própria?'],
  ['L', 340, 'Seria a realização de um sonho, segurança para os meus filhos.'],
  ['C', 420, 'Nossa empresa tem trinta anos de mercado e é autorizada pelo Banco Central, somos referência em consórcio.'],
  ['C', 540, 'A nossa metodologia é de acompanhamento ponta a ponta, do planejamento até a contemplação.'],
  ['C', 660, 'Temos categorias de consórcio de imóvel, de automóvel e de serviços.'],
  ['C', 780, 'Comparando: na compra à vista você descapitaliza; no financiamento paga juros altos; o consórcio é uma compra programada.'],
  ['C', 960, 'A contemplação acontece por sorteio ou por lance: lance livre, lance fixo e lance embutido.'],
  ['C', 1140, 'Com a carta de crédito você tem poder de compra à vista e pode usar para quitar ou construir.'],
  ['C', 1320, 'Vamos para a simulação: um crédito de R$ 300 mil com parcela de R$ 1.900 em 200 meses.'],
  ['L', 1440, 'Cabe no meu orçamento, mas preciso conversar com o meu marido.'],
  ['C', 1500, 'Combinado. Vamos agendar a próxima reunião para quinta às 19h com vocês dois? Te envio a proposta por e-mail.'],
  ['L', 1530, 'Fechado, quinta às 19h.'],
];

/** V1 com "queima de largada" (simulação antes do SPIN) e promessa de contemplação. */
const V1_BAD = [
  ['C', 5, 'Oi Maria, tudo bem? Então, né, vou estar te mostrando a simulação.'],
  ['C', 60, 'Olha, um crédito de R$ 200 mil fica com parcela de R$ 1.500, né, rapidinho a gente resolve.'],
  ['L', 90, 'Hum, entendi.'],
  ['C', 120, 'E pode ficar tranquila que você vai ser contemplada no primeiro mês, é garantido, né.'],
  ['L', 150, 'Vou pensar e te dou um retorno.'],
];

/** V2 em que o lead pede para pensar e o consultor isola a objeção e agenda. */
const V2_STALL = [
  ['C', 5, 'Boa noite, Maria, tudo bem? Desde a última vez, como estão as coisas?'],
  ['C', 60, 'Obrigado pelo tempo. O objetivo de hoje é validar a proposta para você tomar uma decisão ao final.'],
  ['C', 120, 'Na nossa última conversa você me disse que o seu objetivo era sair do aluguel.'],
  ['C', 240, 'Desenhei uma proposta com uma cota no grupo 1234, com estratégia de lance embutido.'],
  ['L', 400, 'Gostei, mas vou pensar e conversar com o meu marido.'],
  ['C', 430, 'Faz todo sentido. Além disso, existe algo que te impede? Vamos marcar com ele amanhã às 19h?'],
];

/** Converte uma conversa em falas no formato da TranscriptStore. */
function toEntries(lines, startMs) {
  const t0 = startMs || Date.UTC(2026, 11, 4, 17, 0, 0);
  return lines.map(([who, sec, text], i) => ({
    id: `e${i}`,
    speaker: who === 'C' ? CONSULTANT : LEAD,
    startedAt: t0 + sec * 1000,
    updatedAt: t0 + sec * 1000 + Math.max(2000, text.split(' ').length * 350),
    text,
    isStarred: false,
  }));
}

module.exports = { CONSULTANT, LEAD, V1_GOOD, V1_BAD, V2_STALL, toEntries };
