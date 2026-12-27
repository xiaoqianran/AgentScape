import {describe,it,expect} from 'vitest';
import {readProductRoute,productUrl,draftUrl,LINKS} from '../../apps/spline-home/src/product/navigation.js';
import {CONCEPTS,CONCEPT_CATEGORIES} from '../../apps/spline-home/src/product/concepts.js';
describe('product workspace',()=>{
 it('uses direct paths and preserves old shell bookmarks',()=>{
  for(const path of ['/imagination','/imagination/','/imagination/index.html'])expect(readProductRoute(new URL(path,'https://local.test'))).toBe('imagination');
  expect(readProductRoute(new URL('https://local.test/#/templates'))).toBe('worlds');
  expect(readProductRoute(new URL('https://local.test/#/unknown'))).toBe('home');
  expect(LINKS.district).toBe('/apps/life/?mode=host');
  expect(productUrl('imagination')).toBe('/imagination/');
 });
 it('opens real draft types and encodes names',()=>{
  expect(draftUrl({id:'a&b',kind:'code-project'})).toContain('codeProject=a%26b');
  expect(draftUrl({id:'a&b',kind:'authoring'})).toContain('authoring=a%26b');
  expect(new URL(LINKS.create,'https://local.test').searchParams.get('authoring')).toBe('new');
 });
 it('has unique concepts and consistent categories',()=>{
  expect(new Set(CONCEPTS.map(c=>c.id)).size).toBe(CONCEPTS.length);
  expect(CONCEPT_CATEGORIES[0]).toBe('全部');
  for(const c of CONCEPTS){expect(c.story).toBeTruthy();expect(c.implementation).toBeTruthy();expect(CONCEPT_CATEGORIES).toContain(c.category);}
 });
});
