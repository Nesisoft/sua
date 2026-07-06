import { greeting, money, titleCase } from './format';

describe('format utils', () => {
  it('greets warmly', () => {
    expect(greeting('Kwame')).toBe('Akwaaba, Kwame');
  });

  it('formats money from minor units', () => {
    expect(money(8500)).toBe('GH₵85.00');
    expect(money(0)).toBe('GH₵0.00');
  });

  it('title-cases snake_case values', () => {
    expect(titleCase('teacher_no_show')).toBe('Teacher No Show');
  });
});
