# DESIGN.md — o padrão visual e de toque do AutorizaNF

> **Regra:** toda tela nova e todo ajuste de tela existente segue este documento.
> Se algo aqui conflitar com o que já existe no código, este documento vence e o
> código se ajusta — em fatias, nunca num big bang.
>
> Objetivo: a sensação do iOS (clareza, profundidade, movimento físico) **na
> web**. Não somos Flutter nem SwiftUI: não existe catálogo Cupertino aqui, então
> cada princípio da Apple é traduzido pro equivalente web abaixo.

---

## 0. Os três princípios (da própria Apple)

1. **Clareza** — texto legível, hierarquia óbvia, ícone que se explica.
2. **Deferência** — a interface serve o conteúdo, não compete com ele.
3. **Profundidade** — camadas e movimento contam onde você está e de onde veio.

Na prática, quando estiver em dúvida: **tire coisa da tela, aumente o espaço,
diminua a decoração.**

---

## 1. Tipografia — Satoshi

Fonte única do sistema: **Satoshi** (Indian Type Foundry, via Fontshare).

- Licença: **livre pra uso pessoal e comercial, sem atribuição**. Mas **NÃO
  pode ser auto-hospedada** sem consentimento por escrito da ITF — use a API do
  Fontshare. Não baixe o arquivo pra dentro do projeto.
- Carregamento (substitui Plus Jakarta Sans + Inter no `index.html`):

```html
<link rel="preconnect" href="https://api.fontshare.com" crossorigin>
<link rel="stylesheet"
      href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700,900&display=swap">
```

- Pilha completa (fallback enquanto carrega e se o CDN falhar):

```css
--fonte: 'Satoshi', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
```

### Escala (baseada na Dynamic Type do iOS, adaptada pra web)

| Papel | Tamanho | Peso | Entrelinha | Onde usar |
|---|---|---|---|---|
| `titulo-grande` | 34px | 900 | 1.1 | topo de área, valor em destaque |
| `titulo` | 28px | 700 | 1.15 | título de página |
| `secao` | 22px | 700 | 1.2 | título de bloco |
| `corpo-forte` | 17px | 500 | 1.4 | rótulo importante, item de lista |
| `corpo` | **17px** | 400 | 1.5 | **padrão de leitura — nunca menor** |
| `apoio` | 15px | 400 | 1.45 | texto secundário |
| `legenda` | 13px | 500 | 1.35 | rótulo de campo, metadado |
| `mini` | 11px | 600 | 1.3 | selo, contador (MAIÚSCULA + tracking .04em) |

Regras:
- **17px é o corpo.** O padrão web de 14px parece apertado e "de sistema".
- Título grande e valores em dinheiro levam `letter-spacing: -0.02em`.
- Número de dinheiro, placa e chave usam **variante tabular**:
  `font-variant-numeric: tabular-nums` (coluna não dança).
- Placa e chave de acesso continuam em monoespaçada.

---

## 2. Espaço, raio e sombra

**Grade de 8** (com meio-passo de 4): `4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 56`.
Nada de valor solto fora dessa lista.

**Raio de canto:**

| Token | Valor | Onde |
|---|---|---|
| `raio-controle` | 12px | botão, selo, chip |
| `raio-campo` | 14px | input, select, textarea |
| `raio-cartao` | 22px | cartão, bloco de lista |
| `raio-folha` | 28px | modal, painel, sheet |
| `raio-pilula` | 999px | pílula, avatar, alternador |

**Sombra — sutil e em duas camadas** (contato + elevação). Sombra pesada é o
erro mais comum de quem imita iOS:

```css
--sombra-1: 0 1px 2px rgb(16 24 40 / .04), 0 4px 12px -4px rgb(16 24 40 / .06);
--sombra-2: 0 1px 2px rgb(16 24 40 / .05), 0 12px 32px -8px rgb(16 24 40 / .10);
--sombra-3: 0 8px 48px -12px rgb(16 24 40 / .18); /* só modal/sheet */
```

Borda hairline sempre junto: `1px solid rgb(16 24 40 / .06)`.

---

## 3. Movimento — mola, não curva seca

Movimento do iOS é **física**, não `ease-in-out`. Em CSS puro isso se faz com
`linear()`, que amostra uma equação de mola real.

```css
/* mola suave — entrada de elemento, troca de aba, expandir */
--mola: linear(0, .0039, .0157, .0603 3.98%, .1364, .2461 12.16%, .3184,
  .3928, .4682 20.14%, .6193, .7458 30.15%, .8459, .9231, .9807 42.68%,
  1.0243 48.55%, 1.0499 55.13%, 1.0559 62.3%, 1.0465 72.44%, 1.0148 89.34%, 1);

/* mola curta — press de botão, selo aparecendo */
--mola-curta: linear(0, .1876, .5219 12.5%, .8709, 1.0369 25%, 1.0762,
  1.0844 37.5%, 1.0663, 1.0374 50%, 1.0113, .9964 62.5%, .9911, .9944 75%,
  .999, 1.0011 87.5%, 1.0022, 1.0011, 1);

--dur-micro: 180ms;  /* press, selo, checkbox */
--dur-tela: 260ms;   /* troca de tela, expandir bloco */
--dur-folha: 380ms;  /* modal/sheet subindo */
```

Regras:
- Entrada de tela **acima de ~250ms lê como "carregando"**; abaixo de 200ms lê
  como instantâneo. Fique nessa faixa.
- **Toda animação respeita `prefers-reduced-motion: reduce`** (já existe no
  projeto — mantenha).
- Nada de animar `width`/`height`/`top`/`left`: só `transform` e `opacity`.

---

## 4. Toque — o que faz parecer "gostoso"

- **Alvo mínimo de 44×44px.** Sem exceção em tela de celular (a página do
  gestor e a do estoque são usadas com a mão, no pátio).
- **Press tátil:** `transform: scale(.96)` + leve queda de opacidade, com
  `--mola-curta`. Todo botão e todo cartão clicável.
- **Vibração (haptic): NÃO usar.** Decisão do Guilherme (22/07/2026): o celular
  **não deve vibrar** em nenhuma ação. O retorno de toque é **sempre só visual**
  (o press que encolhe/esmaece já basta). Não chamar `navigator.vibrate`.
- **Sem hover como informação essencial:** no celular não existe hover. Hover é
  enfeite; o estado real vem de selo, cor ou texto.
- `touch-action: manipulation` nos alvos (mata o atraso de 300ms e o zoom por
  duplo toque).

---

## 5. Materiais e navegação

- **Barra de topo translúcida com desfoque**, conteúdo passando por baixo:

```css
background: rgb(255 255 255 / .72);
backdrop-filter: blur(20px) saturate(180%);
-webkit-backdrop-filter: blur(20px) saturate(180%);
```
  Sempre com fundo sólido de fallback (`@supports not (backdrop-filter: blur(1px))`).

- **Transição de tela** com a View Transitions API (mesma página/SPA — suporte
  estável em Chrome 111+, Firefox 133+, Safari 18+). Padrão iOS: a tela nova
  **entra da direita**, a antiga sai um pouco pra esquerda e escurece de leve.
  Voltar faz o inverso. Sempre atrás de `document.startViewTransition?.()` —
  navegador sem suporte só troca a tela, sem quebrar.

- **Áreas seguras** (notch e barra de gestos do iPhone):
  `padding-bottom: max(16px, env(safe-area-inset-bottom))` em barra fixa e modal.

- **Modal como folha:** sobe de baixo, cantos `raio-folha` só em cima, arrasta
  pra baixo pra fechar quando for tela de celular.

---

## 6. Listas agrupadas (o padrão "Ajustes do iPhone")

Para tela de configuração e formulário longo:

- Bloco com `raio-cartao`, fundo elevado, **sem borda entre bloco e fundo**.
- **Cabeçalho da seção** em `mini` MAIÚSCULA, cinza, fora do bloco.
- **Rodapé de seção** explicando a regra em `apoio` — é onde mora a explicação
  em português simples (o Guilherme lê isso).
- **Separador entre linhas recuado à esquerda**, alinhado com o texto (não
  encosta na borda), 1px na cor de separador.
- Linha com toque: rótulo à esquerda, valor + chevron `›` à direita.

---

## 7. Cor — tokens de papel, não hex solto

Nunca escreva cor crua na tela. Use o papel:

| Token | Papel |
|---|---|
| `--fundo` / `--fundo-elevado` | fundo da página / do cartão |
| `--texto` / `--texto-2` / `--texto-3` | principal / secundário / desabilitado |
| `--separador` | linha entre itens |
| `--marca` | azul-marinho Blue (identidade atual) |
| `--sucesso` / `--aviso` / `--perigo` | verde / âmbar / vermelho |

Contraste mínimo **4.5:1** em texto (o projeto já corrigiu isso uma vez, de
`gray-400` pra `gray-500` — não regrida).

**Modo escuro:** com os papéis definidos, o escuro é só um segundo mapa de
valores. Enquanto os papéis não existirem em todas as telas, **não ligue o
modo escuro pela metade** — meia tela escura é pior que nenhuma.

*(Feito em 23/07/2026: o segundo mapa vive em `:root[data-theme='dark']` no
`index.css`, e não em `@media (prefers-color-scheme: dark)` — assim a pessoa
escolhe claro/escuro/automático em Configurações em vez de obedecer ao
sistema à força. O “automático” consulta o `prefers-color-scheme` no
`lib/tema.ts`.)*

**Cor de SIGNIFICADO ≠ cor de papel.** Papel é a estrutura da tela
(`--fundo`, `--texto`, `--separador`). Significado é o que a cor *diz*:
âmbar = atenção, vermelho = perigo, verde = ok, azul = marca. Significado
continua vindo da paleta (`bg-amber-50`, `text-red-700`) — não force token de
papel nela. O que o escuro faz é virar essa paleta pelo outro lado, na
variável, dentro do `:root[data-theme='dark']`:

- **50 / 100 / 200 / 300** (fundo de faixa, selo e borda) viram versões
  ESCURAS da mesma cor;
- **800 / 900** (que no projeto só aparecem como texto) viram tinta CLARA;
- **500 / 600 / 700 NÃO podem virar na variável**: nesses degraus a mesma cor
  é fundo de botão sólido (`bg-red-600`) *e* tinta de texto (`text-red-600`).
  A tinta é tratada por regra de classe (`[data-theme='dark'] .text-red-600`),
  que ganha do utilitário por especificidade e deixa o botão em paz.

Ao criar uma tela nova, use os degraus como sempre — isso já está resolvido no
`index.css`. Só cuide de **não** usar um degrau 500/600/700 novo como texto sem
conferir se ele tem regra de classe no escuro.

---

## 8. Ordem de aplicação (fatias testáveis)

Cada fatia sobe sozinha e é conferível na tela. Nunca faça tudo de uma vez.

1. **Fundação** — Satoshi + escala de tipos + tokens de espaço/raio/sombra no
   `index.css`. Não muda layout nenhum; a tela inteira já respira diferente.
2. **Toque** — press tátil, alvo de 44px, `touch-action`, vibração no Android.
3. **Movimento** — molas via `linear()` nas entradas e expansões.
4. **Navegação** — barra translúcida com desfoque + View Transitions + áreas
   seguras.
5. **Listas agrupadas** — começando por Configurações (é a tela mais parecida
   com "Ajustes").
6. **Cor por papel** — trocar hex solto por token.
7. **Modo escuro** — só depois da fatia 6.

---

## 9. Checklist de toda tela nova

Antes de dizer "pronto", confira:

- [ ] Corpo de texto em 17px; nada essencial abaixo de 13px
- [ ] Espaçamentos só da grade de 8 (com meio-passo de 4)
- [ ] Raio e sombra vindos dos tokens (nada de valor inventado)
- [ ] Todo alvo clicável ≥ 44px com press tátil
- [ ] Animação com mola, ≤ 260ms, respeitando `prefers-reduced-motion`
- [ ] Funciona sem hover (teste mentalmente com o dedo)
- [ ] Cor por token de papel, contraste ≥ 4.5:1
- [ ] Números de dinheiro com `tabular-nums`
- [ ] Barra fixa/modal respeitando `env(safe-area-inset-*)`
- [ ] Estado vazio escrito em português simples, dizendo o que fazer

---

## Fontes consultadas

- Satoshi / licença e API: fontshare.com
- Molas em CSS com `linear()`: joshwcomeau.com, motion.dev
- View Transitions API: developer.mozilla.org
- Vibração no iOS: github.com/mdn/browser-compat-data (issue 29166)
- Materiais, escala e grade de 8: guias de HIG 2026
