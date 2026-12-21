import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { PrivateHomeTour } from './PrivateHomeTour';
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

type ElementProps = {hidden?: boolean; children?: ReactNode; onClick?: () => void; api?: unknown; suspended?: boolean};
function* walk(node: ReactNode): Generator<ReturnType<typeof element>> {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<ElementProps>(child)) continue;
    yield element(child.type, child.props);
    if (child.type === CartridgeShelf) {
      yield* walk(CartridgeShelf());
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
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each(['authenticated', 'loggedOut'] as const)('古い2Dへの深いリンクから起動できない (%s)', state => {
    vi.stubGlobal('window', {location: new URL('https://example.invalid/breakout?game=breakout#breakout')});
    const {render, api} = userSession(state);
    const node = render();
    const html = renderToStaticMarkup(node);
    expect(html).toContain('3Dゲームを準備中');
    expect(html).not.toMatch(/ブロック崩し|<canvas/);
    expect(button(node, '遊ぶ')).toBeUndefined();
    expect(api.getSave).not.toHaveBeenCalled();
    expect([...walk(node)].some(el => el.type === PrivateHomeTour)).toBe(state === 'authenticated');
  });

  it('ゲーム公開停止後もログインとログアウトが動く', async () => {
    const {render, auth} = userSession('loggedOut');
    const login = button(render(), 'ログイン');
    expect(login?.props.onClick).toBeTypeOf('function');
    login?.props.onClick?.();
    await Promise.resolve();
    expect(auth.signIn).toHaveBeenCalledOnce();
    const logout = button(render(), 'ログアウト');
    expect(logout?.props.onClick).toBeTypeOf('function');
    logout?.props.onClick?.();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(button(render(), 'ログイン')).toBeDefined();
  });
});
