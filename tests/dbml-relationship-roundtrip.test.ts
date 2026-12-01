import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import type { ErSchema } from '../src/model/types'
import { useDiagramStore } from '../src/stores/diagram'
import { generateDbml } from '../src/utils/codePlaceholder'
import { buildDbmlPatch, compileDbml } from '../src/utils/dbmlImport'
import { buildModelSavePayload } from '../src/utils/persist'

function apply(schema: ErSchema, text: string) {
  const compiled = compileDbml(text)
  assert.equal(compiled.ok, true, compiled.ok ? '' : compiled.message)
  if (!compiled.ok) throw new Error(compiled.message)
  return buildDbmlPatch(schema, compiled.value)
}

const empty: ErSchema = { entities: [], relationships: [] }

test('repairs a legacy invalid one-to-one ref and persists both non-PK endpoints', () => {
  const legacy: ErSchema = {
    entities: [
      { id: 'gmp', name: 'GMP', fields: [{ id: 'gmp_hash', name: 'cd_hash_rcc', type: 'TEXT', isPK: false, isFK: false }] },
      { id: 'rcc', name: 'RCC', fields: [{ id: 'rcc_hash', name: 'cd_hash', type: 'TEXT', isPK: false, isFK: true, referencedEntityId: 'gmp' }] },
    ],
    relationships: [{ id: 'rel', fromEntityId: 'gmp', toEntityId: 'rcc', fromCardinality: 'ZERO_OR_ONE', toCardinality: 'ZERO_OR_ONE' }],
  }
  const original = generateDbml(legacy)
  assert.match(original, /Ref: GMP\.id - RCC\.cd_hash/)
  assert.equal(compileDbml(original).ok, false)
  const corrected = original.replace('GMP.id - RCC.cd_hash', 'GMP.cd_hash_rcc - RCC.cd_hash')
  const patch = apply(legacy, corrected)
  assert.equal(patch.schema.relationships[0]?.id, 'rel')
  const reloaded = JSON.parse(JSON.stringify(patch.schema)) as ErSchema
  const result = generateDbml(reloaded)
  assert.match(result, /Ref: GMP\.cd_hash_rcc - RCC\.cd_hash/)
  assert.equal(compileDbml(result).ok, true)
  assert.equal(generateDbml(apply(reloaded, result).schema), result)
})

test('store Apply saves the corrected fields in schema and DBML export', () => {
  setActivePinia(createPinia())
  const store = useDiagramStore()
  const text = `Table GMP {
  cd_hash_rcc text
}
Table RCC {
  cd_hash text
}
Ref: GMP.cd_hash_rcc - RCC.cd_hash`
  assert.equal(store.applyDbml(text).success, true)
  const payload = buildModelSavePayload(store.state, { schema: true, exports: true })
  const persisted = JSON.parse(JSON.stringify(payload)) as { schema: ErSchema; exports: { dbml: string } }
  assert.match(persisted.exports.dbml, /Ref: GMP\.cd_hash_rcc - RCC\.cd_hash/)
  assert.equal(generateDbml(persisted.schema), persisted.exports.dbml)
})

test('keeps edited endpoints and IDs when relationship direction is reversed', () => {
  const tables = `Table A {
  id int [pk]
  alternate int
}
Table B {
  id int [pk]
  a_id int
  other int
}`
  const initial = apply(empty, `${tables}\nRef: A.id < B.a_id`).schema
  const id = initial.relationships[0]!.id
  const changed = apply(initial, `${tables}\nRef: B.other > A.alternate`)
  assert.equal(changed.schema.relationships[0]?.id, id)
  assert.equal(changed.stats.changedRels, 1)
  assert.match(generateDbml(changed.schema), /Ref: A\.alternate < B\.other/)
})

test('preserves relationship IDs for reordered refs sharing an entity pair', () => {
  const tables = `Table A {
  id int [pk]
  alternate int
}
Table B {
  first int
  second int
  third int
}`
  const first = apply(empty, `${tables}\nRef: A.id < B.first\nRef: A.alternate < B.second`).schema
  const [firstId, secondId] = first.relationships.map((rel) => rel.id)
  const next = apply(first, `${tables}\nRef: A.alternate < B.third\nRef: A.alternate < B.second`).schema
  assert.deepEqual(next.relationships.map((rel) => rel.id), [firstId, secondId])
  assert.match(generateDbml(next), /Ref: A\.alternate < B\.third\nRef: A\.alternate < B\.second/)
})

test('round-trips inline refs and self-loops without substituting primary keys', () => {
  const text = `Table Node {
  id int [pk]
  code int
  parent_code int [ref: > Node.code]
}`
  const schema = apply(empty, text).schema
  const output = generateDbml(schema)
  assert.match(output, /Ref: Node\.parent_code > Node\.code/)
  assert.equal(compileDbml(output).ok, true)
  assert.equal(generateDbml(apply(schema, output).schema), output)
})
