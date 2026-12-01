import type { ErSchema, ErEntity, ErField, ErProject, ErRelationship, Cardinality, LogicalCardinality } from '../model/types'

// ─── DBML serializer ─────────────────────────────────────────────────────────
// FKs are expressed ONLY as explicit Ref: lines (never as inline [ref: ...]):
// the binder rejects duplicate same-endpoint refs (code 5001), so emitting
// both would make our own output fail validation.

function escapeDbmlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function dbmlNoteValue(value: string): string {
  if (/\r?\n/.test(value)) {
    return `'''${value.replace(/\r\n/g, '\n')}'''`
  }
  return `'${escapeDbmlString(value)}'`
}

function dbmlProjectBlock(project: ErProject): string {
  const lines: string[] = []
  if (project.databaseType !== undefined) {
    lines.push(`  database_type: '${escapeDbmlString(project.databaseType)}'`)
  }
  if (project.note !== undefined) lines.push(`  Note: ${dbmlNoteValue(project.note)}`)
  const name = project.name ? ` ${project.name}` : ''
  return `Project${name} {${lines.length ? `\n${lines.join('\n')}\n` : '\n'}}`
}

function dbmlFieldLine(f: ErField, notNull: boolean): string {
  const flags: string[] = []
  if (f.isPK) flags.push('pk')
  // [not null] only on FK holders (never on pure PKs) — it feeds the import's
  // one-side optionality inference, and PKs must not flip the other endpoint
  if (notNull) flags.push('not null')
  if (f.note) flags.push(`note: ${dbmlNoteValue(f.note)}`)
  const annotation = flags.length ? ` [${flags.join(', ')}]` : ''
  return `  ${f.name} ${f.type}${annotation}`
}

function pkFieldName(entity: ErEntity): string {
  return entity.fields.find((f) => f.isPK)?.name ?? 'id'
}

function isMandatory(c: Cardinality | LogicalCardinality): boolean {
  return c === 'ONE' || c === 'ONE_OR_MANY'
}

interface FkSides {
  fromEntity: ErEntity
  toEntity: ErEntity
  fromField?: ErField
  toField?: ErField
  fkOnTo?: ErField
  fkOnFrom?: ErField
}

function fkSides(rel: ErRelationship, schema: ErSchema, used?: Set<string>): FkSides | null {
  const fromEntity = schema.entities.find((e) => e.id === rel.fromEntityId)
  const toEntity   = schema.entities.find((e) => e.id === rel.toEntityId)
  if (!fromEntity || !toEntity) return null
  const fromField = fromEntity.fields.find((f) => f.id === rel.fromFieldId)
  const toField = toEntity.fields.find((f) => f.id === rel.toFieldId)
  // Legacy relationships have no endpoint fields; infer them as before.
  const free = (entityId: string, f: ErField) => !used?.has(`${entityId} ${f.name}`)
  const toCandidates = fromField && toField ? [toField] : toEntity.fields
  const fromCandidates = fromField && toField ? [fromField] : fromEntity.fields
  const fkOnTo = toCandidates.find((f) => f.isFK && f.referencedEntityId === fromEntity.id && free(toEntity.id, f))
  const fkOnFrom = !fkOnTo
    ? fromCandidates.find((f) => f.isFK && f.referencedEntityId === toEntity.id && free(fromEntity.id, f))
    : undefined
  return { fromEntity, toEntity, fromField, toField, fkOnTo, fkOnFrom }
}

function relLine(rel: ErRelationship, sides: FkSides): string {
  const { fromEntity, toEntity, fromField, toField, fkOnTo, fkOnFrom } = sides
  const fromCol = fromField && toField ? fromField.name : fkOnTo ? pkFieldName(fromEntity) : (fkOnFrom?.name ?? 'id')
  const toCol = fromField && toField ? toField.name : fkOnTo ? fkOnTo.name : pkFieldName(toEntity)
  const op = cardinalityToDbmlOp(rel.fromCardinality, rel.toCardinality)
  const refPrefix = rel.refName ? `Ref ${rel.refName}:` : 'Ref:'
  const commentText = rel.refComment ?? (!rel.refName ? rel.label : undefined)
  const comment = commentText ? ` // ${commentText}` : ''
  return `${refPrefix} ${fromEntity.name}.${fromCol} ${op} ${toEntity.name}.${toCol}${comment}`
}

export function generateDbml(schema: ErSchema): string {
  // [not null] on an FK holder iff the OPPOSITE endpoint is mandatory — the
  // import mirrors this to recover ONE vs ZERO_OR_ONE (the many-side axis
  // stays unknowable in DBML and keeps its default/preserved value)
  const usedFk = new Set<string>()
  const notNull = new Set<string>()
  const refs: string[] = []
  for (const rel of schema.relationships) {
    const sides = fkSides(rel, schema, usedFk)
    if (!sides) continue
    if (sides.fkOnTo) usedFk.add(`${sides.toEntity.id} ${sides.fkOnTo.name}`)
    if (sides.fkOnFrom) usedFk.add(`${sides.fromEntity.id} ${sides.fkOnFrom.name}`)
    if (sides.fkOnTo && isMandatory(rel.fromCardinality)) {
      notNull.add(`${sides.toEntity.id} ${sides.fkOnTo.name}`)
    }
    if (sides.fkOnFrom && isMandatory(rel.toCardinality)) {
      notNull.add(`${sides.fromEntity.id} ${sides.fkOnFrom.name}`)
    }
    refs.push(relLine(rel, sides))
  }
  const tables = schema.entities.map((entity) => {
    const fields = entity.fields.map((f) => dbmlFieldLine(f, notNull.has(`${entity.id} ${f.name}`))).join('\n')
    const note = entity.note ? `\n\n  Note: ${dbmlNoteValue(entity.note)}` : ''
    return `Table ${entity.name} {\n${fields}${note}\n}`
  })

  // Blank line between tables and before the Refs block; Refs stay packed
  const parts: string[] = []
  if (schema.project) parts.push(dbmlProjectBlock(schema.project))
  if (tables.length) parts.push(tables.join('\n\n'))
  if (refs.length) parts.push(refs.join('\n'))
  return parts.join('\n\n')
}

// Maps cardinality pair to DBML ref operator
function cardinalityToDbmlOp(from: Cardinality, to: Cardinality): string {
  const isMany = (c: Cardinality | LogicalCardinality) => c === 'MANY' || c === 'ZERO_OR_MANY' || c === 'ONE_OR_MANY'
  if (isMany(from) && isMany(to)) return '<>'
  if (isMany(from)) return '>'
  if (isMany(to))   return '<'
  return '-'
}

// ─── Mermaid serializer ───────────────────────────────────────────────────────

function mermaidFieldLine(f: ErField): string {
  const pkfk = f.isPK ? ' PK' : f.isFK ? ' FK' : ''
  // Sanitize type for Mermaid (no parentheses)
  const type = f.type.replace(/\(.*\)/, '')
  return `    ${type} ${f.name}${pkfk}`
}

function cardinalityToMermaid(c: Cardinality | LogicalCardinality, side: 'from' | 'to'): string {
  // Returns the Mermaid half-connector symbol for a given side
  // (MANY is a logical placeholder kept for future use)
  switch (c) {
    case 'ONE':         return '||'
    case 'MANY':        return side === 'from' ? '}|' : '|{'
    case 'ONE_OR_MANY': return side === 'from' ? '}|' : '|{'
    case 'ZERO_OR_ONE':  return side === 'from' ? '|o' : 'o|'
    case 'ZERO_OR_MANY': return side === 'from' ? '}o' : 'o{'
  }
}

function relToMermaid(rel: ErRelationship, schema: ErSchema): string | null {
  const fromEntity = schema.entities.find((e) => e.id === rel.fromEntityId)
  const toEntity   = schema.entities.find((e) => e.id === rel.toEntityId)
  if (!fromEntity || !toEntity) return null

  const fromSym = cardinalityToMermaid(rel.fromCardinality, 'from')
  const toSym   = cardinalityToMermaid(rel.toCardinality, 'to')
  const label   = rel.label ?? ''
  return `  ${fromEntity.name} ${fromSym}--${toSym} ${toEntity.name} : "${label}"`
}

export function generateMermaid(schema: ErSchema): string {
  const entities = schema.entities.map((entity) => {
    const fields = entity.fields.map(mermaidFieldLine).join('\n')
    return `  ${entity.name} {\n${fields}\n  }`
  })

  const relationships = schema.relationships
    .map((rel) => relToMermaid(rel, schema))
    .filter(Boolean)

  return ['erDiagram', ...entities, '', ...relationships].join('\n')
}
