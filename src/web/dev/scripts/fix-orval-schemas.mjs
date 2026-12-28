// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const schemaPath = path.resolve(scriptDir, '../../shared/generated/patrolliAPI.schemas.type.ts')

if (!fs.existsSync(schemaPath)) {
	console.error(`[fix-orval-schemas] File not found: ${schemaPath}`)
	process.exit(1)
}

let content = fs.readFileSync(schemaPath, 'utf8')
const original = content

// Orval emits nothing for a `{}` default on a $ref, which is a syntax error.
content = content.replace(/^(export const \w+Default = );$/gm, '$1{};')

// Orval can omit the zod import from the reusable schemas file.
if (!/^import \* as zod from ['"]zod['"]/m.test(content)) {
	content = content.replace(/^export /m, "import * as zod from 'zod';\n\nexport ")
}

const patches = [
	{
		name: 'bgpListenerEventsDefault',
		// Keep narrow literal type for BgpEvents.default(bgpListenerEventsDefault)
		unpatched:
			/(export const bgpListenerEventsDefault = \{[^}]*on_full:\s*['"]drop['"])(?!\s*as const)/,
		patched: /export const bgpListenerEventsDefault = \{[^}]*on_full:\s*['"]drop['"]\s*as const/,
		replacement: '$1 as const'
	},
	{
		name: 'listenerMatchStrategyDefault',
		// Keep narrow literal type for ListenerItemMatchStrategy.default(listenerMatchStrategyDefault)
		unpatched:
			/(export const listenerMatchStrategyDefault = \{\s*method:\s*['"]none['"])(?!\s*as const)/,
		patched:
			/export const listenerMatchStrategyDefault = \{\s*method:\s*['"]none['"]\s*as const/,
		replacement: '$1 as const'
	},
	{
		name: 'ValueOwned',
		// Zod v4 recursive union requires explicit cast to satisfy ZodType<ValueOwned>
		unpatched:
			/(export const ValueOwned: zod\.ZodType<ValueOwned> = zod\.union\(\[[\s\S]*?\]\))(?!\s*as unknown as zod\.ZodType<ValueOwned>);?(?=\s*\n+export type ValueOwnedOutput)/,
		patched:
			/export const ValueOwned: zod\.ZodType<ValueOwned> = zod\.union\(\[[\s\S]*?\]\)\s*as unknown as zod\.ZodType<ValueOwned>;?(?=\s*\n+export type ValueOwnedOutput)/,
		replacement: '$1 as unknown as zod.ZodType<ValueOwned>'
	}
]

for (const patch of patches) {
	if (patch.unpatched.test(content)) {
		content = content.replace(patch.unpatched, patch.replacement)
	} else if (!patch.patched.test(content)) {
		console.warn(
			`[fix-orval-schemas] Warning: pattern "${patch.name}" not found in ${schemaPath}`
		)
	}
}

if (content !== original) {
	fs.writeFileSync(schemaPath, content, 'utf8')
	console.log('[fix-orval-schemas] Patched shared/generated/patrolliAPI.schemas.type.ts')
} else {
	console.log('[fix-orval-schemas] Already up to date')
}
