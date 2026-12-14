import { test, expect } from 'bun:test';
import { esmLibFor, rewriteEsmImports } from './esm-imports';

const GSAP = 'https://testingcf.jsdelivr.net/npm/gsap@3.15.0/+esm';
const PINIA = 'https://cdn.jsdelivr.net/npm/pinia@3.0.4/+esm';

test('esmLibFor knows the bundled libraries on jsDelivr only', () => {
  expect(esmLibFor(GSAP)?.id).toBe('gsap');
  expect(esmLibFor(PINIA)?.id).toBe('pinia');
  expect(esmLibFor('https://cdn.jsdelivr.net/npm/async-wait-until@2.0.31/+esm')?.id).toBe('async-wait-until');
  expect(esmLibFor('https://cdn.jsdelivr.net/npm/gsap@2.1.0/+esm')).toBeNull();
  expect(esmLibFor('https://evil.example/npm/gsap@3.15.0/+esm')).toBeNull();
});

test('rewriteEsmImports turns bundled imports into global reads and loads the build first', () => {
  const html = `<script type="module">import{gsap as e}from'${GSAP}';import P,{createPinia as a}from"${PINIA}";e.to(1);</script>`;
  expect(rewriteEsmImports(html)).toBe(
    `<script src="${GSAP}"></script><script src="${PINIA}"></script><script type="module">const e=window.gsap;const P=window.Pinia,a=window.Pinia.createPinia;e.to(1);</script>`,
  );
});

test('rewriteEsmImports leaves other imports and classic scripts alone', () => {
  const other = `<script type="module">import{x}from'https://cdn.jsdelivr.net/npm/other@1/+esm';</script>`;
  expect(rewriteEsmImports(other)).toBe(other);
  const classic = `<script>var s="import{gsap}from'${GSAP}'";</script>`;
  expect(rewriteEsmImports(classic)).toBe(classic);
});
