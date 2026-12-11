import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../src/services/clipboard';

const { setString } = vi.hoisted(() => ({ setString: vi.fn() }));

vi.mock('react-native', () => ({
  Clipboard: { setString: (text: string) => setString(text) },
}));

describe('copyText', () => {
  beforeEach(() => {
    setString.mockReset();
  });

  it('puts the text on the clipboard and says it did', () => {
    expect(copyText('7Zb4kLTU5tnFqHR3WGbueDMy2mWLXNm7iJkEaBjDcCsy')).toBe(true);
    expect(setString).toHaveBeenCalledWith('7Zb4kLTU5tnFqHR3WGbueDMy2mWLXNm7iJkEaBjDcCsy');
  });

  it('copies nothing and says so when there is no text', () => {
    expect(copyText('')).toBe(false);
    expect(setString).not.toHaveBeenCalled();
  });

  it('says it failed when the clipboard refuses', () => {
    setString.mockImplementation(() => {
      throw new Error('clipboard unavailable');
    });
    expect(copyText('abc')).toBe(false);
  });
});
