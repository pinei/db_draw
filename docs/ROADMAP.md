# Roadmap DBML ↔ DBDraw

Estado da sintaxe DBML ([Core Database Markup](./DBML_SYNTAX.md)) face ao modelo lógico do DBDraw (`ErSchema` em `src/model/types.ts`), ao export (`generateDbml` em `src/utils/codePlaceholder.ts`) e ao Apply (`compileDbml` / `buildDbmlPatch` em `src/utils/dbmlImport.ts`).

Legenda:

| Estado | Significado |
| --- | --- |
| **Done** | Round-trip útil: o Apply entende e o export regenera (ou o efeito no diagrama é o esperado). |
| **Partial** | Aceite/valida ou preserva algo, mas o modelo ou o export ainda não cobrem o construct completo. |
| **Todo** | Fora do modelo / contado como “ignorado” no Apply / não emitido no export. |

Referências de comportamento: `docs/TIPS.md` (Sync DBML → Diagrama) e `AGENTS.md` (Serialização).

---

## Visão rápida

| Área DBML | Estado | Notas |
| --- | --- | --- |
| Project | **Done** | `name`, `database_type`, `Note` em `ErProject`. |
| Schema (`core.user`) | **Todo** | Sem `schema` no modelo; tudo é `public` implícito. |
| Table (nome, campos, ordem) | **Done** | Match por nome exato; ordem espelha o bloco `Table`. |
| Table alias (`as U`) | **Todo** | Não modelado; Refs com alias no Apply curto. |
| Table settings / custom props / `headerColor` | **Todo** | Sem contraparte em `ErEntity`. |
| Column type / name / `pk` | **Done** | Tipo preserva formatação local quando só muda case/args. |
| Column `note` | **Done** | Em `ErField.note`; export em `[note: …]`. |
| Column `not null` (FK) | **Partial** | Consumido só para inferir ONE vs ZERO_OR_ONE no eixo-um; não é flag própria no modelo. |
| Column `unique` / `default` / `increment` / `check` | **Todo** | Contados em `ignored` no Apply. |
| Table `Note` | **Done** | `ErEntity.note` ↔ bloco `Note:` no export. |
| Indexes (não-PK) | **Todo** | Ignorados (exceto PK composta → marca `isPK` nos campos). |
| Composite PK via `indexes { (…) [pk] }` | **Partial** | Import marca `isPK`; export ainda emite `[pk]` por coluna, sem bloco `indexes`. |
| Ref short `Ref:` / `Ref name:` | **Done** | Operadores `<` `>` `-` `<>`; label via `// comentário` ou nome. |
| Ref inline `[ref: …]` | **Partial** | Apply aceita; export **nunca** emite inline (só `Ref:` explícito, evita 5001). |
| Ref long-form `Ref { … }` | **Todo** | Comentário no import: fora de escopo; self-loop long-form incrementa `ignored`. |
| Ref opcional (`>?` `?>` etc.) | **Todo** | Regex do Apply só aceita `<>|>|<|-`. |
| Ref settings (`delete`/`update`/`note`/`color`) | **Todo** | Sem campos em `ErRelationship`. |
| Composite FK | **Todo** | Contado como ignorado. |
| Cross-schema Ref | **Todo** | Depende de Schema. |
| Self-ref / self-loop | **Partial** | Short-form sintetizado (tolerância 5002); layout no canvas OK. |
| Enum / Enum alias | **Todo** | Contados em `ignored`. |
| TablePartial (`~partial`) | **Todo** | Sem modelo; highlight reconhece a keyword. |
| Records / example records | **Todo** | Sem modelo. |
| TableGroup / Note avulsa | **Todo** | Contados em `ignored` (enrichment fora do core ER). |
| Cardinalidade “muitos mandatório” | **Partial** | DBML não expressa; eixo-muitos fica ONE_OR_MANY e preserva ZERO_OR_MANY só no diagrama. |

---

## Detalhe por construct (vs `DBML_SYNTAX.md`)

### Project Definition — **Done**

- Modelo: `ErProject { name?, databaseType?, note? }`.
- Apply: lê `db.project` do `@dbml/parse`.
- Export: bloco `Project … { database_type / Note }`.

### Schema Definition — **Todo**

- Não há `schema` em `ErEntity` / `ErRelationship`.
- Tabelas/enums qualificados (`core.user`) não têm round-trip; o match é pelo `name` que o parser devolve.

**Planejamento:** acrescentar `schema?: string` (default `public`) em entidades (e enums, quando existirem); qualificar `Table`/`Ref` no export; match Apply por `schema.name`.

### Table Definition — **Done** (núcleo) / **Todo** (extras)

| Item | Estado |
| --- | --- |
| `Table name { cols }` | Done |
| Ordem das colunas = ordem do bloco | Done |
| `Note:` de tabela | Done |
| Alias `as U` | Todo |
| Settings / custom properties / `headerColor` | Todo |
| Nomes com aspas / tipos com espaço | Partial — parser aceita; export não re-emite quoting sofisticado |

**Planejamento:** alias como mapa de resolução no Apply; settings de apresentação (`headerColor`) só se houver UI; custom props como bag opcional se precisarmos de fidelidade de arquivo.

### Column Definition — **Partial**

| Setting | Estado |
| --- | --- |
| tipo | Done |
| `pk` / `primary key` | Done |
| `note` | Done |
| `not null` / `null` | Partial (só inferência de cardinalidade no FK) |
| `unique` | Todo |
| `default` | Todo |
| `increment` | Todo |
| `check:` | Todo |
| custom properties | Todo |

**Planejamento:** estender `ErField` com flags/`default`/`checks[]` preservados no Apply e reemitidos no export; `unique` e `increment` como booleanos; UI mínima no card (badges) antes de editor rico.

### Check Definition (bloco `checks { }`) — **Todo**

Sem contraparte. Contado indiretamente via settings de coluna / não modelado a nível de tabela.

**Planejamento:** após checks de coluna; `ErEntity.checks: { expr, name? }[]` + bloco no export.

### Index Definition — **Partial** / **Todo**

- PK composta via `indexes { (a, b) [pk] }`: Apply marca `isPK` nos membros.
- Demais indexes (`unique`, `type`, `name`, expressões, sort `[desc]`): **Todo** (não entram no modelo; não entram em `ignored` por index — só efeitos colaterais de coluna).

**Planejamento:** `ErIndex` por entidade; export em bloco `indexes { }`; PK composta preferir bloco em vez de `[pk]` repetido; UI adiada (modelo + round-trip primeiro).

### Relationships & Foreign Keys — **Partial**

| Item | Estado |
| --- | --- |
| Short `Ref:` / `Ref name:` | Done |
| Operadores `<` `>` `-` `<>` | Done |
| Label `// …` + `refName` / `refComment` | Done |
| Inline `[ref: …]` no Apply | Done (sem settings/nome) |
| Export só com `Ref:` explícito | Done (por desenho) |
| Long-form `Ref { }` | Todo |
| `?` de opcionalidade no operador | Todo |
| `delete` / `update` / note / color | Todo |
| FK composta | Todo |
| Muitos-para-muitos `<>` | Done (duas FKs / flags) |
| Self-loop short-form | Partial (síntese 5002) |

**Planejamento:**

1. Operadores opcionais (`>?` etc.) alinhados a ZERO_* no eixo correspondente.
2. Settings de Ref no modelo (`onDelete` / `onUpdate` / `note`).
3. Long-form no parser de linhas (ou via AST) para self-ref e nomes.
4. FK composta quando houver suporte a multi-coluna no conector/UI (maior).

### Enum Definition — **Todo**

Contado em `ignored`. Tipos de coluna que referenciam enum sobrevivem só como string de tipo.

**Planejamento:** `ErEnum` + valores/notas; render opcional (painel ou tipo no card); export `enum` + uso como `column_type`.

### TablePartial — **Todo**

Keyword no highlighter; sem expand/modelo.

**Planejamento:** baixa prioridade — o `@dbml/parse` já pode expandir no interpret; decidir se o editor mostra partials “fonte” ou só o resultado expandido no Apply.

### Data Sample (`Records`) — **Todo**

Sem modelo nem UI.

**Planejamento:** fora do núcleo ER; só se houver pedido de fixtures/docs no artefato.

### Enrichment fora do core (TableGroup, Note avulsa, Metadata, Colors)

**Todo** / baixo acoplamento ao diagrama ER. Hoje TableGroup e Note avulsa incrementam `ignored`.

---

## Limitações de desenho (não são bugs)

1. **DBML não expressa “muitos mandatório”** — o eixo-muitos no Apply defaulta a `ONE_OR_MANY` e preserva `ZERO_OR_MANY` só se já existir no diagrama.
2. **Export sem `ref:` inline** — evita erro 5001 (refs duplicadas) no binder; o Apply continua a aceitar inline de terceiros.
3. **Match de nomes case-sensitive** — `User` ≠ `user` (nova entidade).
4. **Mermaid** — export read-only; fora deste roadmap de adoção DBML.

---

## Ordem sugerida de implementação (To Do)

Prioridade orientada a fidelidade do arquivo `.dbml` e a constructs já citados em `TIPS.md` como “constraints ignoradas”.

1. **Column constraints no modelo** — `unique`, `default`, `increment`, `not null` como dados (não só inferência); reemitir no export; deixar de contar como `ignored` quando preservados.
2. **Indexes** — PK composta via bloco `indexes`; depois indexes únicos/nomeados.
3. **Ref settings + operadores `?`** — `onDelete`/`onUpdate`/`note`; opcionalidade explícita no operador.
4. **Schema qualification** — `schema` em tabelas/enums/refs.
5. **Enum** — modelo + export/import; highlight/UI leve.
6. **Checks** (coluna e bloco de tabela).
7. **Long-form Ref** e self-ref long-form.
8. **Table alias** na resolução de Refs.
9. **Composite FK** (modelo + geometria).
10. **TablePartial / Records / TableGroup** — conforme demanda de produto.

Cada item deve atualizar em conjunto: `types.ts`, `dbmlImport.ts`, `codePlaceholder.ts`, `docs/TIPS.md` e este roadmap.
