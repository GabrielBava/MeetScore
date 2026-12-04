# Componentes de terceiros

| Arquivo | Componente | Licença |
| --- | --- | --- |
| `anthropic-sdk.mjs` | [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) 1.17.0 + [zod](https://github.com/colinhacks/zod) 4.6.7 (bundle ESM gerado com esbuild) | MIT |
| `jspdf.umd.min.js` | [jsPDF](https://github.com/parallax/jsPDF) 4.2.1 | MIT |
| `fonts/Inter-*.ttf` | [Inter](https://github.com/rsms/inter) (subconjunto latino, convertido para TrueType) | SIL OFL 1.1 (`fonts/OFL.txt`) |

Para regenerar: `npm install && npm run vendor` (SDK, zod e jsPDF) e
`python3 scripts/build-fonts.py` (fontes; requer `fonttools`).
