import { test, expect } from 'bun:test';
import { vendoredBodyFor, vendoredIdFor } from './vendored-cdn';

test('card CDN URLs map to the bundled libraries', () => {
  expect(vendoredIdFor('https://cdn.tailwindcss.com')).toBe('tailwind');
  expect(vendoredIdFor('https://cdn.tailwindcss.com/3.4.17')).toBe('tailwind');
  expect(vendoredIdFor('https://unpkg.com/react@18/umd/react.production.min.js')).toBe('react');
  expect(vendoredIdFor('https://unpkg.com/react-dom@18/umd/react-dom.production.min.js')).toBe('react-dom');
  expect(vendoredIdFor('https://unpkg.com/react@17/umd/react.production.min.js')).toBe('react@17');
  expect(vendoredIdFor('https://unpkg.com/react-dom@17.0.2/umd/react-dom.production.min.js')).toBe('react-dom@17');
  expect(vendoredIdFor('https://unpkg.com/@arco-design/web-react/dist/arco.min.js')).toBe('arco');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/@arco-design/web-react@2.66.0/dist/arco.min.js')).toBe('arco');
  expect(vendoredIdFor('https://unpkg.com/@babel/standalone/babel.min.js')).toBe('babel');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/@babel/standalone@7.24.0/babel.min.js')).toBe('babel');
  expect(vendoredIdFor('https://unpkg.com/vue@3/dist/vue.global.js')).toBe('vue');
  expect(vendoredIdFor('https://cdnjs.cloudflare.com/ajax/libs/vue/3.4.21/vue.global.prod.min.js')).toBe('vue');
  expect(vendoredIdFor('https://unpkg.com/vue-router@4/dist/vue-router.global.prod.js')).toBe('vue-router');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/vue-router/dist/vue-router.global.prod.min.js')).toBe('vue-router');
  expect(vendoredIdFor('https://cdnjs.cloudflare.com/ajax/libs/vue-router/4.5.0/vue-router.global.prod.min.js')).toBe('vue-router');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/emoji-picker-element@^1/index.js')).toBe('emoji-picker-element');
  expect(vendoredIdFor('https://unpkg.com/emoji-picker-element@1.21.0/index.js')).toBe('emoji-picker-element');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/marked/marked.min.js')).toBe('marked');
  expect(vendoredIdFor('https://unpkg.com/marked@15.0.7/marked.min.js')).toBe('marked');
  expect(vendoredIdFor('https://cdnjs.cloudflare.com/ajax/libs/marked/15.0.0/marked.min.js')).toBe('marked');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js')).toBe('html2canvas');
  expect(vendoredIdFor('https://html2canvas.hertzen.com/dist/html2canvas.min.js')).toBe('html2canvas');
});

test('other versions and hosts are not served', () => {
  expect(vendoredIdFor('https://unpkg.com/react@16/umd/react.production.min.js')).toBeNull();
  expect(vendoredIdFor('https://unpkg.com/@arco-design/web-react@1/dist/arco.min.js')).toBeNull();
  expect(vendoredIdFor('https://unpkg.com/vue@2/dist/vue.js')).toBeNull();
  expect(vendoredIdFor('https://unpkg.com/vue-router@3/dist/vue-router.js')).toBeNull();
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/emoji-picker-element@2/index.js')).toBeNull();
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/marked@4.3.0/marked.min.js')).toBeNull();
  expect(vendoredIdFor('https://unpkg.com/html2canvas@0.5.0/dist/html2canvas.min.js')).toBeNull();
  expect(vendoredIdFor('https://unpkg.com/dist/html2canvas.min.js')).toBeNull();
  expect(vendoredIdFor('https://cdn.tailwindcss.com.evil.com/')).toBeNull();
});

test('ES module URLs for gsap, pinia and async-wait-until map to their global builds', () => {
  expect(vendoredIdFor('https://testingcf.jsdelivr.net/npm/gsap@3.15.0/+esm')).toBe('gsap');
  expect(vendoredIdFor('https://cdn.jsdelivr.net/npm/pinia@3.0.4/+esm')).toBe('pinia');
  expect(vendoredBodyFor('https://cdn.jsdelivr.net/npm/async-wait-until@2.0.31/+esm')).toContain('asyncWaitUntil');
  expect(vendoredIdFor('https://unpkg.com/gsap@3.15.0/+esm')).toBeNull();
});
