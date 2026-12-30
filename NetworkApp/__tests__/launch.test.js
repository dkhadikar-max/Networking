// The real app (navigation, sign-in state, screens) against a stand-in server. Nothing here reaches the network.
import React from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react-native';

const mockStore = new Map();
jest.mock('expo-secure-store', () => ({ getItemAsync: async k => mockStore.get(k) ?? null, setItemAsync: async (k, v) => { mockStore.set(k, v); }, deleteItemAsync: async k => { mockStore.delete(k); } }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: () => {}, getPermissionsAsync: async () => ({ status: 'denied' }), requestPermissionsAsync: jest.fn(async () => ({ status: 'denied' })), addNotificationResponseReceivedListener: () => ({ remove() {} }) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, loadAsync: async () => {} }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: require('react-native').View }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const App = require('../App').default;
const api = require('../src/utils/api').default;
const Notifications = require('expo-notifications');
const { clearBlocked } = require('../src/utils/blocked');

const ME = { id: 'me', name: 'Asha Rao', email: 'asha@example.com', onboarding_stage: 'complete', photos: ['https://x.test/a.jpg'], interests: ['a', 'b', 'c'], intent: 'collaborate', location: 'Pune', bio: 'Ten years in sales', birth_date: '1990-01-01', currently_exploring: 'a designer', trust_score: 70 };
const NEW = { id: 'me', name: 'Asha Rao', email: 'asha@example.com', onboarding_stage: 'acquisition', photos: [], interests: [] };
const person = (id, name, x) => ({ id, name, photos: [], interests: [], skills: [], currently_exploring: `people like ${name}`, ...x });
const BEN = person('ben', 'Ben Ode'), CARA = person('cara', 'Cara Lim'), DAN = person('dan', 'Dan Roy');

let calls, answers;
const key = c => `${c.method.toUpperCase()} ${c.url.split('?')[0]}`;
api.defaults.adapter = async config => {
  calls.push({ key: key(config), url: config.url, app: config.headers['X-BYN-App'], auth: config.headers.Authorization, body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data });
  const a = answers[key(config)] ?? { status: 404, data: { error: 'Not found' } };
  const response = { headers: {}, config, statusText: '', ...(typeof a === 'function' ? a() : a) };
  if (response.status < 400) return response;
  throw Object.assign(new Error(`status ${response.status}`), { config, response });
};
const ok = (data, headers = {}) => ({ status: 200, data, headers }), no = (status, data) => ({ status, data });
const sent = k => calls.filter(c => c.key === k);
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 60)); });
const tap = async label => { await act(async () => { fireEvent.press(screen.getByLabelText(label)); }); await settle(); };
const type = (label, text) => fireEvent.changeText(screen.getByLabelText(label), text);

async function open(me = ME, more = {}) {
  mockStore.clear();
  if (me) { mockStore.set('nw_tok', 'tok'); mockStore.set('nw_me', JSON.stringify(me)); }
  calls = [];
  answers = {
    'GET /api/me': ok(me), 'GET /api/discover': ok({ remaining: 30, profiles: [BEN, CARA] }), 'POST /api/skip': ok({ ok: true }), 'POST /api/connect': ok({ match: false }),
    'GET /api/connections': ok([{ user: BEN, connection: { id: 'c1', created_at: new Date().toISOString() }, lastMessage: { text: 'Hello Asha', from: 'ben', created_at: new Date().toISOString() }, unread_count: 1 }]),
    'GET /api/messages/c1': ok([{ id: 'm1', from: 'ben', text: 'Hello Asha', created_at: new Date().toISOString() }]), 'GET /api/conversation-starters/c1': ok({ prompts: [] }), 'GET /api/onboarding/stage': ok({ stage: me?.onboarding_stage }),
    'GET /api/profiles/ben': ok(BEN), ...more,
  };
  render(<App />);
  await settle(); await settle();
}
beforeEach(() => { clearBlocked(); Notifications.requestPermissionsAsync.mockClear(); jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

describe('signing in and joining', () => {
  test('a new member needs a name, an email, 18+ and the terms before anything is sent', async () => {
    await open(null, { 'POST /api/auth/magic-link/request': ok({ ok: true }) });
    await tap('Join free'); await tap('Email me a code');
    expect(sent('POST /api/auth/magic-link/request')).toHaveLength(0);
    screen.getByText('Tick both boxes to join.');
    type('Your name', 'Asha Rao'); type('Email', 'asha@example.com');
    await tap('I am 18 or older'); await tap('I agree to the Terms and Privacy Policy'); await tap('Email me a code');
    expect(sent('POST /api/auth/magic-link/request')[0].body).toEqual({ name: 'Asha Rao', email: 'asha@example.com', age_confirmed: true });
    screen.getByText('Check your email');
  });
  test('the code signs them in, a wrong one says so, and the sign-in is kept in secure storage', async () => {
    await open(null, { 'POST /api/auth/passwordless/otp/request': ok({ ok: true }), 'POST /api/auth/passwordless/otp/verify': no(400, { error: 'That code is wrong or has expired.' }), 'GET /api/me': ok(ME) });
    await tap('I already have an account'); type('Email', 'asha@example.com'); await tap('Email me a code');
    await act(async () => { type('Code', '111111'); }); await settle();
    screen.getByText('That code is wrong or has expired.'); expect(mockStore.has('nw_tok')).toBe(false);
    answers['POST /api/auth/passwordless/otp/verify'] = ok({ token: 'fresh', user: ME });
    await act(async () => { type('Code', '123456'); }); await settle(); await settle();
    expect(mockStore.get('nw_tok')).toBe('fresh'); screen.getByText('Ben Ode');
  });
  test('every call says it is the app, and a renewed sign-in replaces the old one', async () => {
    await open(ME, { 'GET /api/me': ok(ME, { 'x-session-token': 'renewed' }) });
    expect(calls.every(c => c.app === '1')).toBe(true); expect(mockStore.get('nw_tok')).toBe('renewed');
  });
  test('a sign-in the server refuses goes back to the start and is forgotten', async () => {
    await open(ME, { 'GET /api/me': no(401, { error: 'Invalid or expired token' }) });
    expect(mockStore.has('nw_tok')).toBe(false); screen.getByLabelText('Join free');
  });
  test('joining asks who they would like to meet and an adult birthday, birthday first', async () => {
    await open(NEW, { 'PUT /api/me': no(400, { error: 'You need to be 18 or older to use BYN' }), 'POST /api/onboarding/intent': ok({ stage: 'profile' }) });
    await tap('Continue'); expect(sent('PUT /api/me')).toHaveLength(0); screen.getByText('Say who you’d like to meet, in a few words.');
    await tap('Find Clients'); type('Who would you like to meet?', 'shop owners'); type('Birth day', '31'); await tap('Birth month');
    await act(async () => { fireEvent.press(screen.getByText('February')); }); await settle(); type('Birth year', '2015'); await tap('Continue');
    expect(sent('PUT /api/me')).toHaveLength(0); // 31 February isn't a day
    type('Birth day', '3'); await tap('Continue');
    expect(sent('PUT /api/me')[0].body).toEqual({ currently_exploring: 'shop owners', birth_date: '2015-02-03' });
    screen.getByText('You need to be 18 or older to use BYN'); expect(sent('POST /api/onboarding/intent')).toHaveLength(0);
  });
  test('the card needs a photo, role, current work and bio', async () => {
    await open({ ...NEW, onboarding_stage: 'profile', birth_date: '1990-01-01', currently_exploring: 'shop owners' });
    await tap('See who’s here');
    screen.getByText('Still needed: photo, role, what you’re working on, bio'); expect(sent('POST /api/onboarding/profile')).toHaveLength(0);
    type('Your role', 'Founder'); type('What are you working on?', 'a stock app'); type('Short bio', 'Too short'); screen.getByText('Still needed: photo, bio');
  });
});

describe('Discover', () => {
  test('shows their words as the headline; Skip and Connect send the right person', async () => {
    await open();
    screen.getByText('people like Ben Ode');
    await act(async () => { fireEvent.press(screen.getByLabelText('Skip')); }); await waitFor(() => expect(sent('POST /api/skip')[0].body).toEqual({ targetId: 'ben' }));
    await settle(); await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => expect(sent('POST /api/connect')[0].body).toEqual({ userId: 'cara' }));
  });
  test('notifications are only asked about after the first Connect', async () => {
    await open(); expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
  });
  test('a match opens the chat', async () => {
    await open(ME, { 'POST /api/connect': ok({ match: true, connectionId: 'c1' }) });
    await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => screen.getByText('You and Ben are connected'));
    await tap('Message Ben'); await waitFor(() => screen.getByText('Hello Asha'));
  });
  test('an unfinished profile is asked for the rest instead of failing, and nothing is sent', async () => {
    await open({ ...ME, location: '', interests: [] }); await tap('Connect'); await settle();
    screen.getByText('Before you connect with Ben'); expect(sent('POST /api/connect')).toHaveLength(0);
  });
  test('a failed Connect puts the person back and says why', async () => {
    await open(ME, { 'POST /api/connect': no(500, { error: 'Internal server error' }) });
    await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => screen.getByText('Something went wrong. Please try again.')); screen.getByText('Ben Ode'); expect(screen.queryByText(/Internal server/)).toBeNull();
  });
  test.each([
    ['out of connects for today', ok({ limited: true, remaining: 0, profiles: [] }), 'That’s everyone for today'],
    ['seen everyone', ok({ remaining: 30, profiles: [] }), 'You’ve seen everyone for now'],
    ['server down', no(503, { error: 'Service temporarily unavailable. Please retry' }), 'We couldn’t load people'],
  ])('%s has its own message', async (_, answer, words) => { await open(ME, { 'GET /api/discover': answer }); screen.getByText(words); });
  test('someone new is shown before anyone skipped earlier', async () => { await open(ME, { 'GET /api/discover': ok({ remaining: 30, profiles: [{ ...DAN, skipped_before: true }, CARA] }) }); screen.getByText('Cara Lim'); expect(screen.queryByText('Dan Roy')).toBeNull(); });
  test('with nobody new left, people skipped earlier come back and say so', async () => { await open(ME, { 'GET /api/discover': ok({ remaining: 30, profiles: [{ ...DAN, skipped_before: true }] }) }); screen.getByText('Dan Roy'); screen.getByText('Skipped before'); });
});

describe('chat and safety', () => {
  const toChat = async more => { await open(ME, more); await act(async () => { fireEvent.press(screen.getByText('Chats')); }); await settle(); await tap('Chat with Ben Ode, 1 unread'); await settle(); };
  test('a message is sent once, and a failed one stays to try again', async () => {
    await toChat({ 'POST /api/messages/c1': no(500, { error: 'Internal server error' }) });
    type('Message', '  Hi Ben  '); await tap('Send'); screen.getByText('Hi Ben'); screen.getByText('Not sent. Tap to try again.');
    answers['POST /api/messages/c1'] = ok({ id: 'm2' }); await tap('Not sent. Try again'); expect(sent('POST /api/messages/c1').map(c => c.body)).toEqual([{ text: 'Hi Ben' }, { text: 'Hi Ben' }]); expect(screen.queryByText(/Not sent/)).toBeNull();
  });
  test('report and block send what the server expects; a blocked person leaves the app', async () => {
    await toChat({ 'POST /api/report': ok({ ok: true }), 'POST /api/block': ok({ ok: true }) });
    await tap('More options: report or block'); await act(async () => { fireEvent.press(screen.getByText('Report')); }); await tap('Spam or scam'); await act(async () => { fireEvent.press(screen.getByText('Send report')); }); await settle();
    expect(sent('POST /api/report')[0].body).toEqual({ targetId: 'ben', reason: 'Spam or scam' });
    await act(async () => { fireEvent.press(screen.getByText('Block')); }); await act(async () => { fireEvent.press(screen.getByText('Block')); }); await settle(); await settle();
    expect(sent('POST /api/block')[0].body).toEqual({ targetId: 'ben' }); expect(screen.queryByText('Ben Ode')).toBeNull();
  });
  test('deleting the account needs the typed word, and clears this phone', async () => {
    await open(ME, { 'DELETE /api/me': ok({ ok: true }) }); await act(async () => { fireEvent.press(screen.getByText('Profile')); }); await settle(); await tap('Delete account');
    await act(async () => { fireEvent.press(screen.getByText('Delete my account')); }); expect(sent('DELETE /api/me')).toHaveLength(0);
    type('Type DELETE to confirm', 'delete'); await act(async () => { fireEvent.press(screen.getByText('Delete my account')); }); await settle();
    expect(sent('DELETE /api/me')).toHaveLength(1); expect(mockStore.size).toBe(0); screen.getByLabelText('Join free');
  });
  test('signing out also stops this phone’s notifications', async () => {
    await open(); await act(async () => { fireEvent.press(screen.getByText('Profile')); }); await settle(); await tap('Sign out'); await act(async () => { fireEvent.press(screen.getAllByLabelText('Sign out').pop()); }); await settle();
    expect(sent('DELETE /api/me/push-token')[0].auth).toBe('Bearer tok'); expect(mockStore.size).toBe(0);
  });
});

describe('what ships', () => {
  const root = path.join(__dirname, '..'), files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(path.join(d, f.name)) : [path.join(d, f.name)]));
  const code = files(path.join(root, 'src')).map(f => fs.readFileSync(f, 'utf8')).join('\n'), config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  test('nothing sells Premium, shows a price or opens the pricing page (Google Play)', () => { expect(code).not.toMatch(/razorpay|\/upgrade|\/pricing|₹|\$\d/i); });
  test('no camera, microphone, location or file permission', () => { for (const p of ['CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'READ_EXTERNAL_STORAGE']) { expect(config.android.permissions.join()).not.toContain(p); expect(config.android.blockedPermissions).toContain(`android.permission.${p}`); } });
  test('no long dashes in what people read', () => { expect(code.replace(/\/\/.*$/gm, '')).not.toMatch(/[—–]/); });
  test('goals and interests are the ones the website and server know', () => {
    const w = require('../src/utils/words'), read = f => fs.readFileSync(path.join(root, '..', f), 'utf8');
    const goals = read('frontend/components/onboarding/IntentSelector.tsx'), tags = read('frontend/components/onboarding/OpportunityTags.tsx'), filters = read('frontend/components/discover/DiscoverFilters.tsx');
    w.GOALS.forEach(([g]) => expect(goals).toContain(`'${g}'`)); w.INTERESTS.forEach(i => expect(tags).toContain(`'${i}'`)); w.FILTER_GOALS.forEach(g => expect(filters).toContain(`'${g}'`));
  });
});
