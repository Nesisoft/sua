import { qk } from './keys';

describe('query keys', () => {
  it('produces stable static + parameterised keys', () => {
    expect(qk.wallet).toEqual(['wallet']);
    expect(qk.session('s1')).toEqual(['sessions', 's1']);
    expect(qk.messages('c1')).toEqual(['messages', 'c1']);
  });
});
