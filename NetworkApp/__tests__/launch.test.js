// The real app (navigation, sign-in state, screens) against a stand-in server. Nothing here reaches the network.
//   * Discover opens without crashing, for a member without Premium.
//   * Report and block send what the server expects, and never claim success when it failed.
//   * Delete account needs the typed word, clears this device, and is reachable before the profile is finished.
//   * A sign-in the server no longer accepts returns to the sign-in screen.
//   * Nothing in the app sells Premium.
//   * Creating an account opens the website, and never the server address that was retired.
//   * A confirmed member is not asked for an emailed code on a new phone; a new one is.
//   * An exact position never leaves the phone, and permissions the app does not need are blocked.
import React from 'react';
import fs from 'fs';
import path from 'path';
import { Alert, Linking } from 'react-native';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react-native';

const mockStore = new Map();
jest.mock('expo-secure-store', () => ({
  getItemAsync:    async k => mockStore.get(k) ?? null,
  setItemAsync:    async (k, v) => { mockStore.set(k, v); },
  deleteItemAsync: async k => { mockStore.delete(k); },
}));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: () => {},
  getPermissionsAsync:     async () => ({ status: 'denied' }),
  requestPermissionsAsync: async () => ({ status: 'denied' }),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
}));
let mockPosition = null; // null: the member said no
jest.mock('expo-location', () => ({
  Accuracy: { Low: 2 }, requestForegroundPermissionsAsync: async () => ({ status: mockPosition ? 'granted' : 'denied' }),
  getCurrentPositionAsync: async () => ({ coords: mockPosition }),
}));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-screen-capture', () => ({ usePreventScreenCapture: () => {} }));

const App = require('../App').default;
const api = require('../src/utils/api').default;
const { markBlocked, isBlocked, clearBlocked } = require('../src/utils/blocked');

const ME   = { id: 'me', name: 'Asha', email: 'asha@example.com', email_verified: true, is_profile_complete: true, photos: ['https://x.test/a.jpg'], premium: false };
const BEN  = { id: 'ben',  name: 'Ben',  photos: [], skills: [], interests: [] };
const CARA = { id: 'cara', name: 'Cara', photos: [], skills: [], interests: [] };

let calls, answers;
const key = c => `${c.method.toUpperCase()} ${c.url}`;
api.defaults.adapter = async config => {
  calls.push({ key: key(config), body: config.data ? JSON.parse(config.data) : undefined });
  const a = answers[key(config)] ?? { status: 404, data: { error: 'Not found' } };
  const response = { headers: {}, config, statusText: '', ...(typeof a === 'function' ? a() : a) };
  if (response.status < 400) return response;
  throw Object.assign(new Error(`status ${response.status}`), { config, response });
};
const ok   = data => ({ status: 200, data });
const sent = k => calls.filter(c => c.key === k);

function setUp(me = ME) {
  mockStore.clear();
  mockStore.set('nw_tok', 'tok');
  mockStore.set('nw_me', JSON.stringify(me));
  mockPosition = null;
  calls = [];
  answers = {
    'GET /api/me': ok(me),
    'GET /api/discover': ok([BEN, CARA]),
    'GET /api/profiles/ben': ok(BEN),
    'GET /api/liked-me': ok({ count: 2, premium_required: true, previews: [{ photo: null }] }),
    'GET /api/connections': ok([{ user: BEN, connection: { id: 'c1' }, active: true }]),
    'GET /api/messages/c1': ok([{ id: 'm1', from: 'ben', text: 'Hello Asha', created_at: new Date().toISOString() }]),
    'GET /api/conversation-starters/c1': ok({ prompts: [] }),
    'GET /api/profile-status': ok({ profile_score: 40, checklist: {} }),
  };
}
beforeEach(() => {
  clearBlocked();
  setUp();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

// Like waitFor, but lets React finish its updates and the navigation animations between tries.
async function until(check, ms = 8000) {
  for (const end = Date.now() + ms; ;) {
    try { return check(); } catch (e) { if (Date.now() > end) throw e; }
    await act(async () => { await new Promise(r => setTimeout(r, 25)); });
  }
}

const MENU = 'More options: report or block';
async function openBen() {
  render(<App />);
  fireEvent.press(await until(() => screen.getByText('Ben')));
  fireEvent.press(await until(() => screen.getByLabelText(MENU)));
}
async function openSettings() {
  render(<App />);
  await until(() => screen.getByText('Ben'));
  fireEvent.press(screen.getByText('Profile'));
  fireEvent.press(await until(() => screen.getByText(/Settings · Support/)));
  fireEvent.press(await until(() => screen.getByText('Delete Account')));
}
const pressButton = name => fireEvent.press(screen.getByRole('button', { name }));

test('Discover opens for a member without Premium', async () => {
  render(<App />);
  expect(await until(() => screen.getByText('Ben'))).toBeTruthy();
  expect(screen.queryByText('Something went wrong')).toBeNull();
});

describe('report', () => {
  test('sends the reason and details', async () => {
    answers['POST /api/report'] = ok({ ok: true });
    await openBen();
    pressButton('Report');
    pressButton('Send report'); // nothing chosen yet
    expect(sent('POST /api/report')).toHaveLength(0);
    fireEvent.press(screen.getByLabelText('Something else'));
    pressButton('Send report'); // needs details
    expect(sent('POST /api/report')).toHaveLength(0);
    fireEvent.changeText(screen.getByLabelText('Report details'), ' Asked for money ');
    pressButton('Send report');
    expect(await until(() => screen.getByText('Report sent'))).toBeTruthy();
    expect(sent('POST /api/report')[0].body).toEqual({ targetId: 'ben', reason: 'Something else: Asked for money' });
  });
  test.each([
    [500, 'Failed', /could not send your report/],
    [429, 'Too many', /wait an hour/],
    [400, 'You have already reported this user', /reported this member before/],
  ])('status %i is shown honestly', async (status, error, text) => {
    answers['POST /api/report'] = { status, data: { error } };
    await openBen();
    pressButton('Report');
    fireEvent.press(screen.getByLabelText('Spam or scam'));
    pressButton('Send report');
    expect(await until(() => screen.getByText(text))).toBeTruthy();
    expect(screen.queryByText('Report sent')).toBeNull();
  });
});

describe('block', () => {
  test('from a profile: confirms first, then takes the member off Discover', async () => {
    answers['POST /api/block'] = ok({ ok: true });
    await openBen();
    pressButton('Block');
    expect(sent('POST /api/block')).toHaveLength(0);
    pressButton('Block');
    await until(() => expect(screen.queryByLabelText(MENU)).toBeNull());
    expect(sent('POST /api/block')[0].body).toEqual({ targetId: 'ben' });
    expect(await until(() => screen.getByText('Cara'))).toBeTruthy();
    expect(screen.queryByText('Ben')).toBeNull();
  });
  test('a failure is not called a success', async () => {
    answers['POST /api/block'] = { status: 500, data: { error: 'Internal server error' } };
    await openBen();
    pressButton('Block');
    pressButton('Block');
    expect(await until(() => screen.getByText(/could not confirm the block/))).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
  test('can be done from a chat', async () => {
    answers['GET /api/discover'] = ok([CARA]);
    answers['POST /api/block'] = ok({ ok: true });
    render(<App />);
    await until(() => screen.getByText('Cara'));
    fireEvent.press(screen.getByText('Chat'));
    fireEvent.press(await until(() => screen.getByText('Ben')));
    await until(() => screen.getByText('Hello Asha'));
    fireEvent.press(screen.getByLabelText(MENU));
    pressButton('Block');
    pressButton('Block');
    await until(() => expect(screen.queryByText('Hello Asha')).toBeNull());
    expect(sent('POST /api/block')).toHaveLength(1);
  });
});

describe('delete account', () => {
  test('needs the typed word, then clears this device and returns to sign-in', async () => {
    answers['DELETE /api/me'] = ok({ ok: true });
    await openSettings();
    pressButton('Delete my account');
    expect(sent('DELETE /api/me')).toHaveLength(0);
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'delete');
    pressButton('Delete my account');
    await until(() => expect(screen.queryByText('Delete your account?')).toBeNull());
    expect(sent('DELETE /api/me')).toHaveLength(1);
    expect([...mockStore.keys()]).toEqual([]);
  });
  test('a failure says so and keeps them signed in', async () => {
    answers['DELETE /api/me'] = { status: 500, data: { error: 'Failed to delete account' } };
    await openSettings();
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    pressButton('Delete my account');
    expect(await until(() => screen.getByText(/could not finish deleting/))).toBeTruthy();
    expect(mockStore.get('nw_tok')).toBe('tok');
  });
  test('a retry after a lost answer counts as deleted', async () => {
    answers['DELETE /api/me'] = { status: 401, data: { error: 'Account not found' } };
    await openSettings();
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    pressButton('Delete my account');
    await until(() => expect(mockStore.size).toBe(0));
  });
  test.each([
    ['email not verified',   { ...ME, email_verified: false }],
    ['profile not finished', { ...ME, is_profile_complete: false }],
  ])('reachable with %s', async (_, me) => {
    setUp(me);
    render(<App />);
    fireEvent.press(await until(() => screen.getByText(/^Settings, .*account deletion$/)));
    fireEvent.press(await until(() => screen.getByText('Delete Account')));
    expect(await until(() => screen.getByText('Delete your account?'))).toBeTruthy();
  });
});

test('an expired sign-in returns to the sign-in screen', async () => {
  markBlocked('ben');
  answers['GET /api/me'] = { status: 401, data: { error: 'Invalid or expired token' } };
  render(<App />);
  await until(() => expect(mockStore.has('nw_tok')).toBe(false));
  await until(() => expect(screen.queryByText('Discover')).toBeNull());
  expect(screen.queryByText('Verify your email')).toBeNull();
  expect(isBlocked('ben')).toBe(false); // the next person on this phone starts clean
});

test('nothing in the app sells Premium', async () => {
  render(<App />);
  await until(() => screen.getByText('Ben'));
  fireEvent.press(screen.getByText('Likes'));
  expect(await until(() => screen.getByText('2 people liked you'))).toBeTruthy();
  expect(screen.queryByText(/Premium/)).toBeNull();
  const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(path.join(d, f.name)) : path.join(d, f.name)));
  for (const f of files(path.join(__dirname, '../src'))) {
    expect({ f, sells: /razorpay|api\/payments|Go Premium|Upgrade to Premium|Unlock with Premium/i.test(fs.readFileSync(f, 'utf8')) }).toEqual({ f, sells: false });
  }
});

describe('joining', () => {
  async function openSignup() {
    mockStore.clear();
    render(<App />);
    fireEvent.press(await until(() => screen.getByText(/Create one/)));
    fireEvent.press(await until(() => screen.getByText('Join on the website')));
  }

  test('opens the website, and a new member can then sign in', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await openSignup();
    expect(open).toHaveBeenCalledWith('https://buildyournetwork.online/signup');
    expect(sent('POST /api/signup')).toHaveLength(0);

    answers['POST /api/login'] = ok({ token: 'tok', user: ME });
    fireEvent.press(screen.getByText(/^Sign in →/));
    fireEvent.changeText(await until(() => screen.getByPlaceholderText('you@example.com')), ME.email);
    fireEvent.changeText(screen.getByPlaceholderText('••••••••'), 'a-test-password');
    fireEvent.press(screen.getByText('Sign In'));
    expect(await until(() => screen.getByText('Ben'))).toBeTruthy();
  });

  test('says where to go if the browser will not open', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    await openSignup();
    expect(await until(() => screen.getByText(/could not open your browser/))).toBeTruthy();
  });
});

describe('emailed code', () => {
  test('a confirmed member goes straight in on a new phone', async () => {
    render(<App />);
    await until(() => screen.getByText('Ben'));
    expect(screen.queryByText('Verify your email')).toBeNull();
    expect(sent('POST /api/auth/send-otp')).toHaveLength(0);
  });

  test('a member who never confirmed their address is still asked', async () => {
    setUp({ ...ME, email_verified: false });
    answers['POST /api/auth/send-otp'] = ok({ ok: true });
    render(<App />);
    await until(() => screen.getByPlaceholderText('000000'));
    expect(screen.queryByText('Ben')).toBeNull();
    answers['POST /api/auth/verify-otp'] = ok({ ok: true });
    answers['GET /api/me'] = ok(ME);
    fireEvent.changeText(screen.getByPlaceholderText('000000'), '123456');
    fireEvent.press(screen.getByText(/Verify Email/));
    expect(await until(() => screen.getByText('Ben'))).toBeTruthy();
  });
});

describe('privacy', () => {
  test('the position is rounded before it is sent', async () => {
    mockPosition = { latitude: 18.520431, longitude: 73.856744 };
    answers['PUT /api/me'] = ok(ME);
    render(<App />);
    await until(() => expect(sent('PUT /api/me').length).toBeGreaterThan(0));
    sent('PUT /api/me').forEach(c => expect(c.body).toEqual({ lat: 18.52, lng: 73.86 }));
  });

  test('no position is sent when the member says no', async () => {
    render(<App />);
    await until(() => screen.getByText('Ben'));
    expect(sent('PUT /api/me')).toHaveLength(0);
  });

  test('exact location, microphone and camera are blocked', () => {
    const { permissions, blockedPermissions } = require('../app.json').expo.android;
    const names = ['ACCESS_FINE_LOCATION', 'RECORD_AUDIO', 'CAMERA'].map(n => `android.permission.${n}`);
    expect(blockedPermissions).toEqual(expect.arrayContaining(names));
    expect(permissions.filter(p => names.includes(p))).toEqual([]);
  });
});
