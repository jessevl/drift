/**
 * @file funcs.ts
 * @description The function registry of the formula language, the twin of backend/internal/bases/formula/funcs.go: the families (funcsText.ts, funcsMath.ts, funcsLogic.ts, funcsDate.ts, funcsList.ts) under their names, and the aliases of shared/formula-functions.json from the generated manifest. A test keeps the registry and the manifest in step.
 * Used by: the evaluator.
 */
import { FORMULA_FUNCTIONS } from '@/generated/formulaFunctions';
import type { Fn } from './evaluate';
import { TEXT_FUNCTIONS } from './funcsText';
import { MATH_FUNCTIONS } from './funcsMath';
import { LOGIC_FUNCTIONS } from './funcsLogic';
import { DATE_FUNCTIONS } from './funcsDate';
import { LIST_FUNCTIONS } from './funcsList';

/** Every function by lower-case name and alias. */
export const FUNCTIONS: Record<string, Fn> = {};

for (const family of [TEXT_FUNCTIONS, MATH_FUNCTIONS, LOGIC_FUNCTIONS, DATE_FUNCTIONS, LIST_FUNCTIONS]) Object.assign(FUNCTIONS, family);
for (const spec of FORMULA_FUNCTIONS) {
  const f = FUNCTIONS[spec.name.toLowerCase()];
  if (f) for (const alias of spec.aliases) FUNCTIONS[alias.toLowerCase()] = f;
}
