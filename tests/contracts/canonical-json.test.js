import { expect, it } from 'vitest';
import { canonicalJson } from '../../foundation/canonicalJson.js';
import { canonicalAssetJson } from '../../modules/asset/model/AssetInputContracts.js';
import { canonical as canonicalProgrammatic } from '../../application/programmatic-assets/ProgrammaticAssetContract.js';

it('keeps identity bytes stable for sorted numeric keys and escaped Unicode', () => {
  const label = '水\n"A"\\B';
  const input = { '2': { z: label, a: -0 }, '10': [null, true] };
  const expected = `{"10":[null,true],"2":{"a":0,"z":${JSON.stringify(label)}}}`;
  for (const canonical of [canonicalJson, canonicalAssetJson, canonicalProgrammatic]) {
    expect(canonical(input)).toBe(expected);
    expect(canonical({ '10': [null, true], '2': { a: 0, z: label } })).toBe(expected);
  }
});

it('preserves legacy treatment of undefined and sparse arrays', () => {
  for (const canonical of [canonicalJson, canonicalAssetJson, canonicalProgrammatic]) {
    expect(canonical(undefined)).toBeUndefined();
    expect(canonical({ z: undefined, a: [undefined, , 2, null] })).toBe('{"a":[,,2,null],"z":undefined}');
  }
});
