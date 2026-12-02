# Languages

**English** | [Português (Brasil)](pt-BR/languages.md)

PatternFlow writes everything an agent reads in English: prompts, agent
definitions, protocol documents, the registry, plans, commit messages. You may
write and read in your own language; this page says what that costs, why the
kit standardises on English, and how the translation module lets you work in
your language without paying that cost on every session.

## Why English

| Reason | What happens with another language |
|---|---|
| **Tokens** | The same content takes more tokens. Every session that reads a TODO entry, a plan or a standard pays the difference again, and a task is read by several sessions and agents |
| **Time** | Output is generated token by token: more tokens for the same answer is a longer session |
| **One vocabulary** | Lanes, gates, registry keys, event kinds and agent contracts are matched by name. Mixed languages split one concept into several words |
| **Quality** | Models are strongest in English. Anthropic reports Claude's results in other languages as a percentage of its English results: close for widely used languages, lower for others ([multilingual support](https://platform.claude.com/docs/en/build-with-claude/multilingual-support)) |

A model reads your text as it is: it does **not** translate it into English
on its own first. So when you write in another language, every session that
reads your text pays for it: more tokens for the same meaning, and a model
that knows that language less well than English.

The [translation module](#translation-module) moves that cost to one step
outside the sessions: PatternFlow translates your text once, before any
session reads it, and every session reads English from then on.

## Fact check: how many more tokens

Tokenizers are built mostly from English text, so other languages split into
more, shorter pieces.

- Research: the same text translated into different languages can take up to
  15 times more tokens, across 17 tokenizers, including ones built for many
  languages; the gap is largest for languages far from English and for
  non-Latin scripts (Petrov et al., *Language Model Tokenizers Introduce
  Unfairness Between Languages*, NeurIPS 2023,
  [arXiv 2305.15425](https://arxiv.org/abs/2305.15425)).
- This repository: its English docs and their Portuguese (Brazil)
  translations are the same content. Prose only (no code, tables or links),
  measured on eleven of the document pairs:

  | Measure | English | Portuguese | Portuguese / English |
  |---|---:|---:|---:|
  | Words | 4,292 | 4,766 | 1.11 |
  | Characters | 25,337 | 27,717 | 1.09 |
  | Tokens, `cl100k_base` | 5,982 | 7,809 | 1.31 |
  | Tokens, `o200k_base` | 5,965 | 7,035 | 1.18 |

  The Portuguese docs keep technical terms in English, so a text written
  wholly in Portuguese differs more. The two tokenizers are public ones
  (`js-tiktoken`); Claude's tokenizer is not public. To measure your own text
  on Claude, use the token counting endpoint of the Claude API
  ([token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting)).

Rule of thumb: for languages close to English (Portuguese, Spanish, French,
Italian, German) expect roughly a fifth to a third more tokens; for languages
with other scripts (Arabic, Hindi, Chinese, Japanese, Korean, Russian), often
two to several times more. Measure before you decide.

## What stays in your language

- What you read: answers in chat, and the outputs you choose in the
  translation module (below).
- Code comments: they follow your project's own convention.
- Names: product, people, places, currencies, legal terms.

## Translation module

Write in your language; the agents get English. Turn it on in
`.patternflow-ai-factory/factory.config.json`:

```json
"i18n": {
  "language": "pt-BR",
  "condense": true,
  "files": [".patternflow-ai-factory/docs/00-product"],
  "outputs": ["gate", "journal"],
  "glossary": ".patternflow-ai-factory/i18n/glossary.md",
  "onUntranslated": "stop"
}
```

| Key | Meaning | Default |
|---|---|---|
| `language` | Your language, as a tag (`pt-BR`, `es`, `fr`, `ja`...). `null` or English turns the module off | off |
| `condense` | When translating, also cut filler, repetition and politeness. Facts are never removed (see below) | `true` |
| `files` | Documents you write whole, translated file by file | the product docs |
| `outputs` | What comes back in your language: `gate` (the lane gate report) and `journal` (the run journal) | none |
| `glossary` | Terms never translated, one per line: names, domain words, currencies | `.patternflow-ai-factory/i18n/glossary.md` |
| `onUntranslated` | `stop`: the driver does not start while text you wrote is not in English. `warn`: it starts and says so | `stop` |

### How it works

1. **You write in your language**: TODO entries (one section per task) and the
   documents in `files`.
2. **You translate**: `patternflow translate` translates (and condenses) each
   entry and document not in English, in place, through the `fast` tier of
   your [provider](providers.md). Your original is kept in
   `.patternflow-ai-factory/i18n/originals/`. Review with `git diff` and commit.
   `patternflow translate --check` lists what is left.
3. **The run uses English only.** The driver refuses to start while text you
   wrote is not in English (`onUntranslated: "stop"`). A direct-change request
   (`--direct-change-adhoc`) in your language is translated by the driver
   before the session gets it.
4. **You check the meaning at the gate.** The lane gate report shows your
   original under the English entry. With `outputs: ["gate"]`, a copy of the
   report in your language is written next to it (`<task>.lane.<language>.md`).
5. **You read the run in your language.** With `outputs: ["journal"]`, the
   journal of a finished run is copied to
   `.patternflow-ai-factory/i18n/<language>/journal/<run>.md`; `patternflow translate
   --journal <run>` does it for any run. The agents never read these copies.

By turning it on you agree that your inputs are translated before they reach
the model: one cheap translation per change, instead of the extra tokens of
your language in every session that reads them.

### What protects your meaning

- **Code never goes to the model.** Code blocks, inline code, links and task
  ids are replaced by placeholders before the call and put back after it.
- **Facts are checked.** The result must keep every placeholder once, every
  number (`1,5` and `1.5` count as the same) and every glossary term. A
  condensed result that lost one is redone without condensing; if that also
  loses one, your text is left as written and reported.
- **Your original is kept**, shown at the gate, and is what you edit: change
  it, put it back in TODO.md or the document, and translate again.

### Limits

- **Experimental.** The module is tested with a stand-in model; its prompt
  and checks have not yet been measured on real projects. Review every
  translation before you commit it, and report what goes wrong.
- Condensing applies only to text being translated. Text you write in English
  is left as it is.
- Only the TODO, the documents in `files` and direct-change requests are
  translated. Standards and other docs you write in your language: add their
  folder to `files`.
- Gate answers are read as you write them; write the reasoning in English when
  you can.
- The fact check catches lost numbers, code and terms, not a changed meaning:
  that is what the side-by-side view at the gate is for.
