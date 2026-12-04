# MeetScore — Fase 1 (MVP)

Extensão do Google Chrome (Manifest V3) que captura as **legendas ao vivo do Google Meet**,
identifica **quem falou o quê**, organiza cronologicamente e exporta a transcrição limpa
(TXT, Markdown e JSON estruturado) para a análise de qualidade comercial da Fase 2
(metodologia ACE, rapport, controle de tempo e apresentação institucional).

<p>
  <img src="docs/screenshots/widget.png" width="330" alt="Widget gravando a transcrição">
  <img src="docs/screenshots/alerta-legendas.png" width="330" alt="Alerta de legendas desligadas">
</p>

## Instalação (modo desenvolvedor)

1. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e selecione esta pasta (a que contém `manifest.json`).
3. Abra (ou recarregue) uma reunião em `https://meet.google.com/…`.

Não há etapa de build: os scripts são JavaScript puro, carregados diretamente pelo Chrome.

## Como usar

- Ao entrar na chamada, o widget aparece no canto superior direito. Se as legendas (CC)
  estiverem desligadas, ele tenta ligá-las **uma vez** automaticamente. Caso continuem
  desligadas, mostra um alerta com o botão **Ativar legendas** (atalho do Meet: tecla `C`).
- **Status**: ponto vermelho pulsante = *Gravando transcrição*. Use ❚❚ para *Pausar*: nada
  dito durante a pausa entra na transcrição.
- **Feed**: `[tempo decorrido] Participante: texto`. Passe o mouse sobre o tempo para ver o
  horário exato.
- **★ Marcar momento-chave** destaca a fala em andamento (ex.: Apresentação Institucional,
  Fechamento). A estrela de cada fala também alterna a marcação. Atalho global:
  `Alt+Shift+M` (altere em `chrome://extensions/shortcuts`).
- **Copiar / TXT / MD / JSON** exportam a reunião atual.
- ⚙️ **Configurações**: seu nome (substitui o rótulo "Você" que o Meet usa para você), a
  ativação automática das legendas e o botão para limpar a transcrição.
- O widget pode ser **arrastado** pelo cabeçalho e **minimizado** (vira uma pílula com o
  cronômetro). A posição é lembrada.
- **Popup da extensão**: estado da reunião atual, mostrar/ocultar o widget e as últimas 30
  transcrições salvas, com exportação e exclusão.

A transcrição é salva automaticamente a cada 3 s em `chrome.storage.local`. Se a aba for
recarregada, ou se você sair e voltar para a mesma sala (até 30 min depois), a captura
continua na mesma transcrição.

## Formato do JSON (contrato com a Fase 2)

```json
{
  "meeting_metadata": {
    "date": "2026-12-04T14:30:00-03:00",
    "duration_seconds": 2530,
    "participants": ["Carlos Vendedor", "Maria Lima"]
  },
  "transcript": [
    {
      "speaker": "Maria Lima",
      "start_time": "00:01:15",
      "elapsed_seconds": 75,
      "text": "Texto completo do bloco de fala...",
      "is_starred": false
    }
  ]
}
```

- `date`: início da captura (momento em que você entrou na chamada), em ISO-8601 com o fuso local.
- `duration_seconds`: do início até a saída da chamada (ou até agora, se ainda estiver em andamento).
- `participants`: participantes que falaram, na ordem da primeira fala.
- `start_time`: tempo **decorrido** desde o início, no formato `HH:MM:SS`, sempre igual a
  `elapsed_seconds`. O horário de relógio de cada fala é `date + elapsed_seconds`; ele
  também aparece no TXT como `[00:01:15 | 14:31:15]`.

## Arquitetura

```
manifest.json
src/
  shared/                 (sem DOM; testável no Node)
    utils.js              formatação de tempo, normalização, resolução de falante
    text-merge.js         funde o texto do bloco de legenda (crescimento, correções, janela deslizante)
    transcript-store.js   segmentos → blocos de fala (agrupamento, estrela, dedupe, persistência)
    exporters.js          JSON estruturado, TXT, Markdown, download e copiar
    storage.js            chrome.storage.local (configurações e reuniões salvas)
  content/
    meet-dom.js           TODO conhecimento sobre o DOM do Meet (seletores + fallbacks)
    caption-observer.js   MutationObserver no contêiner de legendas (com throttle)
    ui/                   widget em Shadow DOM (overlay.js, overlay-styles.js, icons.js)
    content.js            orquestrador: estado da chamada, sessão, UI, salvamento
  background/service-worker.js   selo REC no ícone e atalho de teclado
  popup/                  reuniões salvas e controle do widget
```

### Como a captura evita linhas duplicadas

O Meet reescreve o mesmo bloco de legenda várias vezes por segundo: ele cresce palavra a
palavra, corrige palavras já exibidas e, em falas longas, descarta o início do bloco. O
MeetScore trata isso em duas camadas:

1. **Segmento = elemento do DOM.** Cada bloco de legenda recebe um id estável (`WeakMap`). A
   cada mutação, o texto do segmento é **substituído**, nunca anexado, por
   `mergeCaptionText()`. Essa função alinha o texto visível com o acumulado e preserva o
   trecho que o Meet já removeu da tela.
2. **Bloco de fala = segmentos consecutivos do mesmo participante.** Eles são agrupados se a
   pausa for menor que 15 s e o bloco tiver menos de 2 min, o que mantém os tempos úteis
   para o controle de tempo. Troca de falante, pausa da captura ou fala sobreposta abrem um
   novo bloco. Se o Meet re-renderizar a lista (o mesmo texto surge num elemento novo), o
   bloco é reconhecido e não é duplicado.

### Seletores do Google Meet (manutenção)

O Meet usa classes ofuscadas que mudam sem aviso. Tudo fica em `src/content/meet-dom.js`
(`SELECTORS`), com fallbacks em camadas:

| O quê | 1º: atributo/ícone estável | 2º: classes conhecidas (dez/2026) | 3º: heurística |
| --- | --- | --- | --- |
| Contêiner de legendas | `div[role=region][aria-label~=Legendas/Captions]` | `.a4cQT` | região focável com blocos |
| Bloco / nome / texto | — | `.TBMuR.bj4p3b` / `.zs7s8d.jxFHg` / `.ygicle` | 1º filho com texto = nome; demais = fala |
| Legendas ligadas? | ícone `closed_caption` / `closed_caption_off` / `translate_cc`+`aria-pressed` | — | `aria-label` "Ativar/Desativar legendas" |
| Em chamada? | ícone `call_end` / "Sair da chamada" | — | ausência de `[data-meeting-code]` (antessala) e `[data-is-connection-lost]` (saiu) |
| Título | `[data-meeting-title]` | `.Jyj1Td` | `document.title` |

Se a captura parar após uma atualização do Meet, inspecione a legenda no DevTools e atualize
`SELECTORS`. O teste e2e cobre o caminho "classes desconhecidas" para garantir o fallback
estrutural.

## Testes

```bash
npm test            # unitários (node:test): fusão de texto, agrupamento, exportação
npm run test:e2e    # carrega a extensão no Chromium (Playwright) contra um Meet simulado
```

O e2e intercepta `https://meet.google.com/abc-defg-hij` e serve `test/e2e/mock-meet.html`,
que reproduz o DOM atual do Meet com a exigência de Trusted Types. A conversa simulada inclui
correções, janela deslizante, falas sobrepostas, re-renderização, pausa e saída. O teste
valida o JSON exportado fala a fala, além de TXT, MD, copiar, minimizar, arrastar, popup e a
retomada após recarregar a aba. `node test/e2e/run-e2e.js --screenshots` regenera as imagens
de `docs/screenshots/`.

## Limitações conhecidas

- A captura depende das legendas do próprio Meet: precisão, idioma e atraso (~1 s) são os do
  Meet. A fala só é capturada com o CC ligado.
- O tempo da reunião começa quando **você** entra na chamada, não quando a sala foi aberta.
- `participants` lista apenas quem falou (participantes calados não aparecem).
- Validado contra um DOM simulado com os seletores atuais. Em reuniões reais, confirme os
  seletores após atualizações do Meet (veja a tabela acima).

## Privacidade

Tudo fica no navegador (`chrome.storage.local`). Nada é enviado a servidores. Informe os
participantes de que a reunião está sendo transcrita: a LGPD exige transparência sobre o
tratamento de dados pessoais.

## Próximos passos (Fase 2 em diante)

- Motor de avaliação consumindo o JSON (ACE, rapport, tempo de fala, apresentação institucional).
- Alternativa de captura mais robusta: algumas extensões leem as legendas direto do canal de
  dados WebRTC do Meet, em vez do DOM. Isso exige um script no "main world" e a decodificação
  de um protocolo não documentado, com manutenção própria. Avaliar se o DOM se mostrar instável.
