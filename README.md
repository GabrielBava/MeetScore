# MeetScore

Extensão do Google Chrome (Manifest V3) que transcreve o **Google Meet em tempo real** e
audita a reunião comercial pelos modelos **V1 — Discovery** e **V2 — Fechamento** (consórcio):

- transcrição com **nome e foto** de quem fala, sem duplicatas, exportável em TXT, MD e JSON;
- **painel fixo à direita**: o Meet encolhe para o painel não cobrir o vídeo;
- **Processo de Condução** ao vivo: etapas do roteiro na ordem, próxima etapa sugerida e
  **alertas críticos** (Regras de Ouro) em tempo real;
- **anotações** por reunião, **captura de tela** (botão ou atalho) e **aviso LGPD** no chat;
- **relatório**: nota 0–10 por etapa com justificativa, evidências e tempo para revisar,
  **Nota Final** e classificação pelo **Modelo de Diagnóstico**, insights 0–8, gráficos,
  **PDF**, pacote **.zip** e envio por **e-mail**.

<p>
  <img src="docs/screenshots/painel-transcricao.png" width="49%" alt="Painel com a transcrição ao vivo">
  <img src="docs/screenshots/painel-conducao.png" width="49%" alt="Processo de Condução com alerta crítico">
</p>
<img src="docs/screenshots/relatorio.png" width="99%" alt="Relatório com nota final e auditoria por etapa">

## Instalação

1. Descompacte o `MeetScore-v0.2.0.zip` numa pasta permanente (o Chrome carrega a extensão
   dessa pasta; não a apague depois).
2. Abra `chrome://extensions` e ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta que contém o `manifest.json`.
4. Fixe o ícone do MeetScore na barra do Chrome e abra (ou recarregue) uma reunião em
   `https://meet.google.com/…`.
5. Em **Opções** (clique direito no ícone › Opções), preencha seu nome, o consultor avaliado
   e, para a auditoria com IA, a chave da API da Anthropic. (Na instalação, o Chrome avisa que a
   extensão acessa `api.anthropic.com`: é o endereço usado só pelo botão **Analisar com IA**.)

Para atualizar: substitua os arquivos da pasta e clique em ↻ no card da extensão em
`chrome://extensions`. Não há etapa de build: os scripts são carregados diretamente.

## Como usar

### Durante a reunião (painel)

| Onde | O que faz |
| --- | --- |
| Cabeçalho | Estado (ponto vermelho + cronômetro = gravando), 📷 capturar tela, 📣 aviso LGPD, ❚❚ pausar, ⚙ configurações rápidas, › recolher para a barra estreita |
| Aba **Transcrição** | `Nome [00:01:15]` + foto do participante + fala. ★ em cada fala marca momento-chave |
| Aba **Condução** | Escolha **V1/V2**, progresso, etapa atual e próxima sugerida (com a dica da planilha), alertas críticos, roteiro numerado (clique para marcar/desmarcar uma etapa manualmente), tempo de fala consultor × cliente e contagem SPIN |
| Aba **Notas** | Bloco de anotações salvo automaticamente **por reunião**; **Inserir tempo** cola `[HH:MM:SS]` |
| Rodapé | ★ Marcar momento-chave, Copiar/TXT/MD/JSON e **Relatório, nota e PDF** |

- **Legendas**: se o CC estiver desligado, o MeetScore liga uma vez automaticamente; se não
  conseguir, mostra o alerta com o botão **Ativar legendas**. Em **Opções** é possível
  **ocultar a barra de legendas do Meet**: ela sai da tela, mas a captura continua nos bastidores.
- **Aviso LGPD**: ao entrar, o painel pergunta se deve avisar a sala; **Enviar aviso** abre o
  chat do Meet, publica a mensagem (editável nas Opções) e fecha o chat. Nas Opções dá para
  escolher *perguntar*, *enviar automaticamente* ou *não avisar*.
- **Captura de tela**: `Alt+Shift+S` (sempre funciona) ou o botão 📷. Por regra do Chrome, o
  botão do painel funciona depois de usar o atalho ou abrir o popup naquela aba, ou sempre, se
  você conceder em **Opções › Captura de tela** a permissão opcional de acesso aos sites. A
  imagem é recortada sem o painel e entra no relatório e no pacote.
- **Atalhos** (altere em `chrome://extensions/shortcuts`): `Alt+Shift+M` marca o momento-chave,
  `Alt+Shift+S` captura a tela.

### Relatório

Abra pelo botão **Relatório, nota e PDF** do painel ou pelo popup (**Relatório** em cada
reunião salva). Na primeira abertura, a página calcula uma **avaliação automática** local para
já haver nota e gráficos.

- **Analisar com IA**: envia a transcrição, as anotações e as métricas locais ao Claude (API da
  Anthropic, com a sua chave) e recebe uma resposta **estruturada**: nota inteira 0–10 por
  etapa conforme a rubrica, justificativa, evidências literais com `[HH:MM:SS]`, tempo de
  revisão, avaliação de cada alerta e os insights. A **Nota Final** (Σ nota × peso) e a
  classificação são sempre calculadas localmente, exatamente pelos pesos e faixas das planilhas.
- **Avaliação automática**: estimativa por palavras-chave, sem enviar nada (teto de 8 por etapa).
- Seletores de **modelo** (V1/V2) e de **consultor avaliado** refazem a avaliação.
- Conteúdo: medidor da Nota Final, classificação, diagnóstico e ação de coaching; auditoria das
  etapas (gráfico + tabela com peso, nota, ponderada, justificativa, evidências e **Revisar em**,
  que leva à fala na transcrição); Regras de Ouro; tabela do Modelo de Diagnóstico com a faixa
  atual destacada; **0** Resumo executivo, **1** Pontos positivos, **2** Pontos de atenção,
  **3** Pontos de melhoria, **4** SPIN Selling, **5** BANT, **6** Vícios de linguagem (com
  correção), **7** Palavras-chave (consultor e lead), **8** Plano de ação (acordos); tempo de
  fala; anotações (editáveis); capturas de tela; transcrição completa.
- **Baixar PDF**: relatório com fonte Inter embutida, gráficos vetoriais, capturas e transcrição.
- **Baixar pacote (.zip)**: PDF + transcrição TXT/MD/JSON + `_analise.json` + anotações + `capturas/*.jpg`.
- **Enviar por e-mail**: *Compartilhar arquivos* (menu de compartilhamento do sistema, quando
  disponível), *Gmail + baixar .zip* ou *App de e-mail + baixar .zip*. O navegador não anexa
  arquivos sozinho a um e-mail: o pacote é baixado e a mensagem abre com destinatário, assunto
  e resumo (nota, classificação, resumo executivo e plano de ação) preenchidos; basta anexar o
  `.zip`. O destinatário padrão fica nas Opções.

### Modelos de auditoria

Os modelos reproduzem as planilhas *Auditoria_V1_Discovery_Consorcio* e
*Auditoria_V2_Fechamento_Consorcio* (`src/shared/audit-models.js`):

| | V1 — Discovery (11 etapas) | V2 — Fechamento (10 etapas) |
| --- | --- | --- |
| Etapas e pesos | 1.1 Rapport 5% · 1.2 ACE 10% · 2 Discovery (SPIN) 20% · 3 Posicionamento Institucional 10% · 4 Nossa Metodologia 10% · 5 Soluções e Categorias 5% · 6 Formas de Aquisição 10% · 7 Contemplações 10% · 8 Utilização do Crédito 5% · 9 Simulação 10% · 10 Próximos Passos 5% | 1.1 Rapport de Reconexão 5% · 1.2 ACE 10% · 2 Recapitulação da V1 10% · 3 Proposta 15% · 4 Viabilidade 10% · 5 Regras e Compliance 10% · 6 Termômetro 10% · 7 Contorno de Objeções 15% · 8 Fechamento 10% · 9 Onboarding 5% |
| Regras de Ouro | 01 Inversão de Ordem (Queima de Largada) · 02 Desequilíbrio do ACE / Tempo · 03 Promessa de Contemplação | 01 V2 Repetitiva · 02 Aceitação passiva do "vou pensar" · 03 Zero Chamada para Ação · 04 Compliance / Churn Precoce |
| Classificação | 9,00+ Padrão Ouro · 7,50+ Consistente · 5,00+ Mecânica/Apressada · abaixo Desestruturada | 9,00+ Fechador Consultivo · 7,50+ Fechamento Consistente · 5,00+ Apresentador Passivo · abaixo Desestruturada |

A condução ao vivo detecta as etapas por palavras-chave na fala do consultor (o roteiro mostra
quando cada etapa foi identificada e marca as que aconteceram fora de ordem); qualquer etapa pode
ser marcada ou desmarcada à mão. Os alertas ao vivo aparecem como aviso no painel.

## Privacidade, LGPD e dados

- Transcrições, anotações, análises e configurações ficam em `chrome.storage.local`; as capturas
  de tela, no IndexedDB da extensão. São guardadas as 30 reuniões mais recentes. Excluir uma
  reunião no popup apaga transcrição, anotações, análise e capturas.
- **Somente** o botão **Analisar com IA** envia dados para fora do navegador: a transcrição, as
  anotações e métricas da reunião vão para `api.anthropic.com` com a **sua** chave da API
  (guardada só neste navegador). A avaliação automática, o PDF, o pacote e o e-mail são gerados
  localmente.
- Avise os participantes de que a reunião está sendo transcrita e analisada: use o aviso no chat
  (LGPD, transparência sobre o tratamento de dados pessoais).

## Formato do JSON da transcrição

O JSON exportado (painel, popup ou pacote) mantém o contrato da Fase 1:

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

- `date`: início da captura, em ISO-8601 com o fuso local; `duration_seconds`: até a saída da
  chamada (ou até agora, se em andamento); `participants`: quem falou, na ordem da primeira fala.
- `start_time`: tempo **decorrido** (`HH:MM:SS`), igual a `elapsed_seconds`. O horário de relógio
  aparece no TXT como `[00:01:15 | 14:31:15]`. As anotações vão no TXT/MD (seção *Anotações*),
  não no JSON.
- A análise completa vai em `…_analise.json` no pacote (notas, justificativas, evidências,
  alertas e insights).

## Arquitetura

```
manifest.json
src/
  shared/                 (sem DOM; testável no Node)
    utils.js, text-merge.js, transcript-store.js   transcrição (fusão de texto, blocos de fala)
    exporters.js          JSON estruturado, TXT, Markdown (com anotações)
    storage.js            configurações, reuniões, anotações, análises e chave da API
    audit-models.js       modelos V1/V2: etapas, pesos, rubricas, alertas, faixas; NF e classificação
    conduction.js         condução ao vivo: detecção de etapas, ordem, alertas, tempo de fala, SPIN
    insights.js           avaliação automática + vícios de linguagem, palavras-chave, BANT, acordos
    zip.js                gerador de .zip (sem compressão)
    shots-db.js           capturas de tela no IndexedDB
  content/
    meet-dom.js           TODO o conhecimento sobre o DOM do Meet (seletores + fallbacks, foto)
    meet-chat.js          publica o aviso LGPD no chat do Meet
    caption-observer.js   MutationObserver no contêiner de legendas
    ui/                   painel fixo em Shadow DOM (overlay.js, overlay-styles.js, icons.js)
    content.js            orquestrador: chamada, sessão, condução, notas, captura, aviso
  background/service-worker.js   selo REC, atalhos, captura e recorte da tela, abrir relatório
  report/                 relatório (report.js), PDF (pdf.js), IA (ai.js), estilos
  options/                página de opções
  popup/                  reunião atual e reuniões salvas
vendor/                   SDK da Anthropic + zod (bundle), jsPDF e fontes Inter (ver vendor/LICENSES.md)
```

- **Painel fixo**: o painel ocupa a lateral direita; o `body` do Meet recebe largura reduzida e
  `transform`, o que faz até os elementos `position: fixed` do Meet caberem à esquerda.
- **Sem duplicatas**: cada bloco de legenda do DOM tem id estável e o texto é *substituído*
  (nunca anexado) por `mergeCaptionText()`, que preserva o que o Meet já tirou da tela; blocos
  consecutivos do mesmo participante são agrupados, e re-renderizações são reconhecidas.
- **Seletores do Meet**: ficam em `src/content/meet-dom.js` (`SELECTORS`), com fallbacks por
  atributos estáveis, classes conhecidas e heurística estrutural. Se a captura parar após uma
  atualização do Meet, inspecione a legenda no DevTools e atualize `SELECTORS`.

## Desenvolvimento e testes

```bash
npm install          # dependências de desenvolvimento (Playwright usa o Chromium do sistema)
npm test             # unitários (node:test): transcrição, exportação, condução, insights, zip, PDF
npm run test:e2e     # extensão real no Chromium contra um Meet simulado
```

O e2e (`test/e2e/run-e2e.js`) serve `test/e2e/mock-meet.html` em `https://meet.google.com/…`
(com Trusted Types) e valida: painel fixo e Meet redimensionado, auto-CC, aviso LGPD no chat,
transcrição exata com foto, JSON/TXT/MD/copiar, anotações, captura de tela, recolher/expandir,
relatório (avaliação automática, PDF e pacote), **análise com IA** contra a API da Anthropic
simulada (stream com saída estruturada), popup com a nota, retomada após recarregar, condução V1
com alerta ao vivo, marcação manual, troca para V2 e barra de legendas oculta. Use
`--screenshots` para regenerar `docs/screenshots/`.

Dependências de terceiros embarcadas em `vendor/`: para regenerar, `npm run vendor` (SDK, zod e
jsPDF) e `python3 scripts/build-fonts.py` (fontes Inter; requer `fonttools`).

Para gerar o pacote de instalação:

```bash
zip -r MeetScore-v0.2.0.zip manifest.json icons src vendor
```

## Limitações conhecidas

- A captura depende das legendas do Meet: precisão, idioma e atraso (~1 s) são os do Meet.
- A identificação do consultor usa o nome configurado (ou o seu, quando o Meet mostra "Você").
  Sem isso, a condução considera todas as falas.
- A detecção ao vivo das etapas e a avaliação automática são estimativas por palavras-chave; a
  auditoria completa é a da IA.
- O tempo da reunião começa quando **você** entra na chamada.
- Validado contra um DOM simulado com os seletores atuais; confirme em reuniões reais após
  atualizações do Meet.
