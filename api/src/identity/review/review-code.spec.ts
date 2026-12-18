import { reviewCodeIssue } from './review-code';

describe('reviewCodeIssue', () => {
  it('accepts an unset code (review sign-in off) and a random one of the right length', () => {
    expect(reviewCodeIssue('', 6)).toBeNull();
    expect(reviewCodeIssue('482915', 6)).toBeNull();
  });

  it('refuses a code the app could not type or that is easy to guess', () => {
    expect(reviewCodeIssue('48291', 6)).toMatch(/exactly 6 digits/);
    expect(reviewCodeIssue('4829150', 6)).toMatch(/exactly 6 digits/);
    expect(reviewCodeIssue('48 915', 6)).toMatch(/digits only/);
    expect(reviewCodeIssue('000000', 6)).toMatch(/repeat one digit/);
    expect(reviewCodeIssue('123456', 6)).toMatch(/consecutive/);
    expect(reviewCodeIssue('890123', 6)).toMatch(/consecutive/);
    expect(reviewCodeIssue('654321', 6)).toMatch(/consecutive/);
  });
});
