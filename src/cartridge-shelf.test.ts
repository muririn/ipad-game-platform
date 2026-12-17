import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { Breakout } from './Breakout';
import { CartridgeShelf } from './CartridgeShelf';
import type { BrowserAuth, BrowserAuthState } from './auth/browser-auth';

const hooks = vi.hoisted(() => ({state: [] as unknown[], cursor: 0}));
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: () => {},
  useRef: (initial: unknown) => hooks.state[hooks.cursor++] ??= {current: initial},
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.state)) hooks.state[slot] = typeof initial === 'function' ? initial() : initial;
    return [hooks.state[slot], (value: unknown) => { hooks.state[slot] = value; }];
  },
}));
vi.mock('./local-client', () => ({localApiEnabled: false, localGameApi: {}}));
vi.mock('./Breakout', () => ({Breakout: () => null}));

type ElementProps = {hidden?: boolean; children?: ReactNode; onClick?: () => void; api?: unknown; suspended?: boolean};
function* walk(node: ReactNode): Generator<ReturnType<typeof element>> {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<ElementProps>(child)) continue;
    yield element(child.type, child.props);
    if (child.type === CartridgeShelf) {
      yield* walk(CartridgeShelf(child.props as Parameters<typeof CartridgeShelf>[0]));
    }
    yield* walk(child.props.children);
  }
}
const element = (type: unknown, props: ElementProps) => ({type, props});
const button = (node: ReactNode, label: string) =>
  [...walk(node)].find(el => el.type === 'button' && renderToStaticMarkup(el.props.children).includes(label));
function userSession(initial: BrowserAuthState) {
  let state = initial;
  const api = {getSave: vi.fn()};
  const auth = {state: () => state, api,
    signIn: vi.fn(async () => { state = 'authenticated'; }),
    signOut: vi.fn(() => { state = 'loggedOut'; }),
  };
  const render = () => { hooks.cursor = 0; return App({auth: auth as unknown as BrowserAuth}); };
  return {api, auth, render};
}

describe('カセット棚の受入', () => {
  beforeEach(() => { hooks.state = []; });

  it('棚に準備中を表示し、起動できる作品だけをネイティブボタンにする', () => {
    const {render} = userSession('authenticated');
    const node = render();
    expect(renderToStaticMarkup(node)).toContain('準備中');
    expect(button(node, '準備中')).toBeUndefined();
    const launch = button(node, '遊ぶ');
    expect(launch?.props.onClick).toBeTypeOf('function');
    // A native button exposes the same activation to touch and keyboard.
    expect([...walk(node)].filter(el => el.type === 'button' && renderToStaticMarkup(el.props.children).includes('遊ぶ'))).toHaveLength(1);
  });

  it('未認証からログインし、開始・棚に戻る・再起動でも本人の保存APIを渡す', async () => {
    const {render, api, auth} = userSession('loggedOut');
    expect(button(render(), '遊ぶ')).toBeUndefined();
    expect([...walk(render())].some(el => el.type === Breakout)).toBe(false);
    const login = button(render(), 'ログイン');
    expect(login?.props.onClick).toBeTypeOf('function');
    login?.props.onClick?.();
    await Promise.resolve();
    expect(auth.signIn).toHaveBeenCalledOnce();
    const launch = button(render(), '遊ぶ');
    expect(launch?.props.onClick).toBeTypeOf('function');
    launch?.props.onClick?.();
    expect([...walk(render())].find(el => el.type === Breakout)?.props.api).toBe(api);
    const back = button(render(), 'カセット棚へ戻る');
    expect(back?.props.onClick).toBeTypeOf('function');
    back?.props.onClick?.();
    const hiddenGame = () => [...walk(render())].some(el => el.props.hidden === true && [...walk(el.props.children)].some(child => child.type === Breakout));
    expect(hiddenGame()).toBe(true);
    expect([...walk(render())].find(el => el.type === Breakout)?.props.suspended).toBe(true);
    button(render(), '遊ぶ')?.props.onClick?.();
    expect([...walk(render())].find(el => el.type === Breakout)?.props.api).toBe(api);
    expect(hiddenGame()).toBe(false);
    expect([...walk(render())].find(el => el.type === Breakout)?.props.suspended).toBe(false);
    button(render(), "ログアウト")?.props.onClick?.();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect([...walk(render())].some(el => el.type === Breakout)).toBe(false);
  });
});
