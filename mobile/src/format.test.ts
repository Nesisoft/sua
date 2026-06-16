import { greeting } from './format';

describe('greeting', () => {
  it('welcomes by name', () => {
    expect(greeting('Kofi')).toBe('Akwaaba, Kofi');
  });
});
