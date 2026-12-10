// Plain JS: the app's tsconfig has no Node types, and this test reads source files
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Reanimated's worklet plugin turns each `function f() { 'worklet'; ... }` into
// `var f = factory([...the functions it calls])`, evaluated in source order: a worklet that
// calls one declared further down captures `undefined` and throws "undefined is not a function"
// on the device, though plain JS (and these tests) would hoist it.
const WORKLET_MODULES = ['src/components/art/tideLift.ts'];

describe('worklet modules', () => {
  for (const file of WORKLET_MODULES) {
    it(`${file} declares every helper before the worklets that call it`, () => {
      const source = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
      const declared = [...source.matchAll(/^(?:export )?function (\w+)\(/gm)].map((m) => ({
        name: m[1],
        at: m.index ?? 0,
      }));
      const problems = [];
      declared.forEach((fn, i) => {
        const end = i + 1 < declared.length ? declared[i + 1].at : source.length;
        const body = source.slice(fn.at, end);
        for (const other of declared) {
          if (other.name === fn.name) continue;
          if (new RegExp(`\\b${other.name}\\(`).test(body) && other.at > fn.at) {
            problems.push(`${fn.name} calls ${other.name}, declared after it`);
          }
        }
      });
      expect(problems).toEqual([]);
    });
  }
});
