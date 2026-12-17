import { Children, isValidElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Breakout } from './Breakout';
import { encodeCheckpoint, localGameApi } from './local-client';

const hooks = vi.hoisted(() => ({ cursor: 0, values: [] as unknown[] }));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useEffectEvent: (effect: unknown) => effect,
  useRef: (initial: unknown) => {
    const slot = hooks.cursor++;
    return hooks.values[slot] ??= {current: initial};
  },
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.values)) hooks.values[slot] = initial;
    return [hooks.values[slot], (value: unknown) => { hooks.values[slot] = value; }];
  },
}));

function* elements(node: ReactNode): Generator<{children?: ReactNode; onClick?: () => void}> {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{children?: ReactNode; onClick?: () => void}>(child)) continue;
    yield child.props;
    yield* elements(child.props.children);
  }
}

describe('サーバー保存からの復元を利用者に確認する', () => {
  it('保存なしと復元成功を区別し、保存日時は捏造しない', async () => {
    hooks.values = [];
    const run = {runId: '12345678-1234-4234-8234-123456789012', gameId: 'breakout', rulesVersion: 'breakout-v1', seed: 42, expiresAt: Date.now() + 60_000};
    const payload = encodeCheckpoint(run, {frames: 0, inputs: []});
    const getSave = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({revision: 2, payload});
    const api = {...localGameApi, getSave};
    const render = () => { hooks.cursor = 0; return [...elements(Breakout({api}))]; };
    const status = () => render().map(el => el.children).find(value => Array.isArray(value) && value.includes('最終保存確認: '));
    const restore = () => render().find(el => el.children === '保存を復元')?.onClick?.();
    expect(status()).toEqual(['最終保存確認: ', 'この画面では未確認']);
    restore();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(status()).toEqual(['最終保存確認: ', 'この画面では未確認']);
    restore();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(getSave).toHaveBeenCalledTimes(2);
    expect(status()).toEqual(['最終保存確認: ', 'サーバー保存から復元済み']);
  });
});
