// The real app (navigation, sign-in state, screens) against a stand-in server. Nothing here reaches the network.
import React from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react-native';

const mockStore = new Map(), mockTap = { data: null }; // mockTap: a notification that was tapped while the app was closed
jest.mock('expo-secure-store', () => ({ getItemAsync: async k => mockStore.get(k) ?? null, setItemAsync: async (k, v) => { mockStore.set(k, v); }, deleteItemAsync: async k => { mockStore.delete(k); } }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: () => {}, getPermissionsAsync: async () => ({ status: 'denied' }), requestPermissionsAsync: jest.fn(async () => ({ status: 'denied' })), addNotificationResponseReceivedListener: fn => { if (mockTap.data) { const { data } = mockTap; mockTap.data = null; fn({ notification: { request: { content: { data } } } }); } return { remove() {} }; } }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, loadAsync: async () => {} }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: require('react-native').View }));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-crypto', () => ({ getRandomBytesAsync: async n => new Uint8Array(n).fill(7), digestStringAsync: async () => 'aa+b/c=', CryptoDigestAlgorithm: {}, CryptoEncoding: {} }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
const mockGoogle = { answer: null };
jest.mock('../src/utils/google', () => ({ GoogleSignin: { configure: jest.fn(), hasPlayServices: async () => true, signOut: async () => {}, signIn: async () => mockGoogle.answer }, isErrorWithCode: () => false, isSuccessResponse: a => !!a, statusCodes: {} }));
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
    await tap('Join free'); await tap('Use email instead'); await tap('Email me a code');
    expect(sent('POST /api/auth/magic-link/request')).toHaveLength(0);
    screen.getByText('Tick both boxes to join.');
    type('Your name', 'Asha Rao'); type('Email', 'asha@example.com');
    await tap('I am 18 or older'); await tap('I agree to the Terms and Privacy Policy'); await tap('Email me a code');
    expect(sent('POST /api/auth/magic-link/request')[0].body).toEqual({ name: 'Asha Rao', email: 'asha@example.com', age_confirmed: true });
    screen.getByText('Check your email');
  });
  test('the code signs them in, a wrong one says so, and the sign-in is kept in secure storage', async () => {
    await open(null, { 'POST /api/auth/passwordless/otp/request': ok({ ok: true }), 'POST /api/auth/passwordless/otp/verify': no(400, { error: 'That code is wrong or has expired.' }), 'GET /api/me': ok(ME) });
    await tap('I already have an account'); type('Email', 'asha@example.com'); await tap('Email me a code instead');
    await act(async () => { type('Code', '111111'); }); await settle();
    screen.getByText('That code is wrong or has expired.'); expect(mockStore.has('nw_tok')).toBe(false);
    answers['POST /api/auth/passwordless/otp/verify'] = ok({ token: 'fresh', user: ME });
    await act(async () => { type('Code', '123456'); }); await settle(); await settle();
    expect(mockStore.get('nw_tok')).toBe('fresh'); screen.getByText('Ben Ode');
  });
  test('signing in shows Google, LinkedIn and a password, and never sends a code by itself', async () => {
    await open(null, { 'POST /api/login': no(401, { error: 'Invalid email or password' }) });
    await tap('I already have an account'); screen.getByLabelText('Continue with Google'); screen.getByLabelText('Continue with LinkedIn');
    type('Email', 'asha@example.com'); type('Password', 'wrong-one'); await tap('Sign in'); screen.getByText(/Wrong email or password/); expect(sent('POST /api/auth/passwordless/otp/request')).toHaveLength(0);
    answers['POST /api/login'] = ok({ token: 'fresh', user: ME }); type('Password', 'right-one'); await tap('Sign in'); await settle();
    expect(sent('POST /api/login').pop().body).toEqual({ email: 'asha@example.com', password: 'right-one' }); screen.getByText('Ben Ode');
  });
  test('Google signs them in; someone without an account is taken to Join and told why', async () => {
    mockGoogle.answer = { data: { idToken: 'google-token' } };
    await open(null, { 'GET /api/auth/google/config': ok({ clientId: 'web-id' }), 'POST /api/auth/google': no(400, { error: 'x', code: 'AGE_REQUIRED' }) });
    await tap('I already have an account'); await tap('Continue with Google'); await settle(); screen.getByText(/no account for that Google address yet/); screen.getByLabelText('I am 18 or older');
    answers['POST /api/auth/google'] = ok({ token: 'fresh', user: ME });
    await tap('Continue with Google'); expect(sent('POST /api/auth/google')).toHaveLength(1); screen.getByText('Tick both boxes to join.'); // not before the boxes
    await tap('I am 18 or older'); await tap('I agree to the Terms and Privacy Policy'); await tap('Continue with Google'); await settle();
    expect(sent('POST /api/auth/google').map(c => c.body)).toEqual([{ credential: 'google-token', age_confirmed: false }, { credential: 'google-token', age_confirmed: true }]); expect(mockStore.get('nw_tok')).toBe('fresh');
  });
  test('LinkedIn: the browser comes back with a code, and only this phone’s secret can use it', async () => {
    const { openAuthSessionAsync } = require('expo-web-browser'); openAuthSessionAsync.mockResolvedValueOnce({ type: 'cancel' }).mockResolvedValueOnce({ type: 'success', url: 'byn://signed-in?code=one-time' });
    await open(null, { 'GET /api/auth/linkedin/config': ok({ enabled: true }), 'POST /api/auth/linkedin/start': ok({ url: 'https://x.test/open' }), 'POST /api/auth/linkedin/finish': ok({ token: 'fresh', user: ME }) });
    await tap('I already have an account'); await tap('Continue with LinkedIn'); expect(sent('POST /api/auth/linkedin/finish')).toHaveLength(0); // closed it: nothing happens
    await tap('Continue with LinkedIn'); await settle();
    expect(sent('POST /api/auth/linkedin/start')[1].body).toEqual({ mode: 'login', challenge: 'aa-b_c' }); expect(sent('POST /api/auth/linkedin/finish')[0].body).toEqual({ code: 'one-time', secret: '07'.repeat(32) }); expect(mockStore.get('nw_tok')).toBe('fresh');
  });
  test('a forgotten password: a code, a new password, signed in', async () => {
    await open(null, { 'POST /api/auth/forgot-password': ok({ ok: true }), 'POST /api/auth/reset-password': ok({ ok: true }), 'POST /api/login': ok({ token: 'fresh', user: ME }) });
    await tap('I already have an account'); type('Email', 'Asha@example.com'); await tap('Forgot password?'); await tap('Email me a code');
    type('Code', '123456'); type('New password', 'long enough'); await tap('Save and sign in'); await settle();
    expect(sent('POST /api/auth/reset-password')[0].body).toEqual({ email: 'asha@example.com', code: '123456', newPassword: 'long enough' }); expect(mockStore.get('nw_tok')).toBe('fresh');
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
  test('Android’s notification question waits until the match screen is closed', async () => {
    await open(ME, { 'POST /api/connect': ok({ match: true, connectionId: 'c1' }) });
    await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => screen.getByText('You and Ben are connected')); await settle();
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    await tap('Keep looking'); await waitFor(() => expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1));
  });
  test('a screen reader only reads the card on top', async () => { await open(); screen.getByLabelText(/More about Ben/); expect(screen.queryByLabelText(/More about Cara/)).toBeNull(); expect(screen.queryByLabelText(/More about Cara/, { includeHiddenElements: true })).not.toBeNull(); });
  test('a match opens the chat', async () => {
    await open(ME, { 'POST /api/connect': ok({ match: true, connectionId: 'c1' }) });
    await act(async () => { fireEvent.press(screen.getByLabelText('Connect')); }); await waitFor(() => screen.getByText('You and Ben are connected'));
    await tap('Message Ben'); await waitFor(() => screen.getByText('Hello Asha'));
  });
  test('an unfinished profile is asked for the rest instead of failing, and nothing is sent', async () => {
    await open({ ...ME, location: '', interests: [] }); await tap('Connect'); await settle();
    screen.getByText('Before you connect with Ben'); expect(sent('POST /api/connect')).toHaveLength(0);
  });
  test('the details before connecting: what is missing is said, a photo is added right there, then the Connect goes out', async () => {
    const full = { ...ME, location: 'Pune', is_profile_complete: true, photos: ['https://img.test/new.jpg'] };
    require('expo-image-picker').launchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///me.jpg', mimeType: 'image/jpeg' }] });
    await open({ ...ME, location: '', photos: [], bio: '' }, { 'POST /api/me/photos': ok({ url: full.photos[0], photos: full.photos }), 'PUT /api/me': ok(full) });
    await tap('Connect'); await settle(); await tap('Save and connect');
    screen.getByText('Please add a photo, your city and a short bio.'); expect(sent('PUT /api/me')).toHaveLength(0);
    await act(async () => { fireEvent.press(screen.getByLabelText('Add a photo')); }); await settle(); screen.getByLabelText('Change your photo');
    type('Your city', 'Pune'); type('Short bio', 'Runs a small clinic'); await tap('Save and connect'); await settle();
    expect(sent('PUT /api/me')[0].body).toEqual({ location: 'Pune', bio: 'Runs a small clinic' }); expect(sent('POST /api/connect')[0].body).toEqual({ userId: 'ben' });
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
    await tap('More options: unmatch, report or block'); await act(async () => { fireEvent.press(screen.getByText('Report')); }); await tap('Spam or scam'); await act(async () => { fireEvent.press(screen.getByText('Send report')); }); await settle();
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

describe('circles, likes, notifications and the profile', () => {
  const post = (id, x) => ({ id, user_id: 'ben', text: 'Looking for a designer', tags: ['Hiring'], links: [], structured_meta: {}, like_count: 2, liked_by_me: false, interest_sent: false, created_at: new Date().toISOString(), author: BEN, interested: [], ...x });
  const feed = posts => ok({ posts, hasMore: false, next_offset: posts.length }), go = async label => { await act(async () => { fireEvent.press(screen.getByLabelText(label)); }); await settle(); };
  const CIRCLES = { 'GET /api/circle-groups': ok({ groups: [], invites: [] }), 'GET /api/notifications/unread-count': ok({ count: 1 }), 'GET /api/priority-messages': ok({ received: [], sent: [], remaining: 3, limit: 3 }) };
  const tab = async name => { await act(async () => { fireEvent.press(screen.getAllByText(name).pop()); }); await settle(); };

  test('five tabs: Discover, Circles, Chats, Connect, Profile', async () => { await open(); ['Discover', 'Circles', 'Chats', 'Connect', 'Profile'].forEach(t => screen.getAllByText(t)); });
  test('Circles: read, like, say you are interested, and write a post', async () => {
    await open(ME, { ...CIRCLES, 'GET /api/circles/feed': feed([post('p1')]), 'POST /api/circles/posts/p1/like': ok({ liked: true, likeCount: 3 }), 'POST /api/circles/posts/p1/collaborate': ok({ ok: true }), 'POST /api/circles/posts': ok({ id: 'new' }) });
    await tab('Circles'); screen.getByText('Looking for a designer'); await go('Like, 2'); screen.getByLabelText('Like, 3');
    await go('I’m interested'); await go('Send interest'); expect(sent('POST /api/circles/posts/p1/collaborate')).toHaveLength(1); expect(sent('POST /api/priority-message')).toHaveLength(0); screen.getByLabelText('Interest sent');
    await go('Post'); type('Your post', 'I need feedback on my app'); await go('Building'); await act(async () => { fireEvent.press(screen.getAllByLabelText('Post').pop()); }); await settle();
    expect(sent('POST /api/circles/posts')[0].body).toEqual({ text: 'I need feedback on my app', tags: ['Building'], structured_meta: {}, links: [] });
  });
  test('Circles: join a circle, and someone reported or blocked leaves the feed', async () => {
    const g = { id: 'g1', name: 'Pune founders', privacy: 'public', member_count: 4, my_role: null };
    await open(ME, { ...CIRCLES, 'GET /api/circle-groups': ok({ groups: [g], invites: [] }), 'GET /api/circle-groups/g1': ok(g), 'POST /api/circle-groups/g1/join': ok({ ok: true }), 'GET /api/circles/feed': feed([post('p1')]), 'POST /api/circles/posts/p1/report': ok({ ok: true }) });
    await tab('Circles'); await go('Options for Ben Ode’s post'); await go('Report'); await go('Spam or selling'); expect(screen.queryByText('Looking for a designer')).toBeNull();
    await go('Find circles'); await go('Join'); expect(sent('POST /api/circle-groups/g1/join')).toHaveLength(1); screen.getByText('4 members');
  });
  test('a new connection waits in Chats, counted on the tab, until somebody says hello', async () => {
    await open(ME, { 'GET /api/connections': ok([{ user: CARA, connection: { id: 'c2', created_at: new Date().toISOString() }, lastMessage: null, hoursLeft: 100, unread_count: 0 }]) });
    await tab('Chats'); screen.getByText('New connections'); screen.getByText('Say hello'); screen.getByLabelText('Say hello to Cara Lim. 4 days left to say hello'); screen.getAllByText('1');
  });
  test('Connect: who liked you, and connecting back opens a match', async () => {
    await open(ME, { 'GET /api/liked-me': ok({ profiles: [CARA], count: 1 }), 'POST /api/connect': ok({ match: true, connectionId: 'c7' }) });
    await tab('Connect'); screen.getByText('Cara Lim'); await go('Connect'); expect(sent('POST /api/connect')[0].body).toEqual({ userId: 'cara' }); screen.getByLabelText('Message Cara'); expect(screen.queryByLabelText('Cara Lim, see profile')).toBeNull();
  });
  test('Connect: Premium members open the complete profile of anyone who liked them, and can connect from it', async () => {
    const full = { ...CARA, bio: 'Built two clinics', working_on: 'a booking app', location: 'Kochi', skills: ['Nursing'], interests: ['HealthTech'], trust_score: 80 };
    await open(ME, { 'GET /api/liked-me': ok({ profiles: [CARA], count: 1, premium_required: false }), 'GET /api/profiles/cara': ok(full) });
    await tab('Connect'); await go('Cara Lim, see profile'); ['Built two clinics', 'Nursing', 'HealthTech'].forEach(t => screen.getByText(t)); await act(async () => { fireEvent.press(screen.getAllByLabelText('Connect').pop()); }); await settle(); expect(sent('POST /api/connect')[0].body).toEqual({ userId: 'cara' });
  });
  test('Connect: free members see a hidden row and a reason for each person, with no price', async () => { await open(ME, { 'GET /api/liked-me': ok({ profiles: [], premium_required: true, count: 3, previews: [{ photo: null, hint: 'Both into HealthTech' }, { photo: null, hint: 'They’re looking to hire' }] }) }); await tab('Connect'); screen.getByText(/3 people have chosen you/); screen.getByText('Both into HealthTech'); screen.getByText('They’re looking to hire'); screen.getByText('And 1 more'); expect(screen.queryByLabelText('Connect')).toBeNull(); expect(screen.queryByLabelText(/see profile/)).toBeNull(); });
  test('notifications open the right place and are marked read', async () => {
    await open(ME, { ...CIRCLES, 'GET /api/circles/feed': feed([]), 'GET /api/notifications': ok({ notifications: [{ id: 'n', type: 'circle_collaborate', actor_id: 'ben', actor_name: 'Ben Ode', read: false, created_at: new Date().toISOString() }] }), 'PATCH /api/notifications/read': ok({ ok: true }), 'POST /api/connect': ok({ match: false }) });
    await tab('Circles'); await go('Notifications, 1 new'); expect(sent('PATCH /api/notifications/read')).toHaveLength(1);
    await act(async () => { fireEvent.press(screen.getByText(/is interested in your post/)); }); await settle(); await act(async () => { fireEvent.press(screen.getAllByLabelText('Connect').pop()); }); await settle(); expect(sent('POST /api/connect')[0].body).toEqual({ userId: 'ben' }); screen.getByLabelText('Connect sent');
  });
  test('edit profile saves every field, and leaving with changes asks first', async () => {
    await open(ME, { 'PUT /api/me': ok({ ...ME, headline: 'Sells well' }) });
    await tab('Profile'); await go('Edit'); type('Headline', 'Sells well'); type('Website', 'asha.test'); await go('Hiring'); await go('Back'); screen.getByText('Leave without saving?'); await go('Keep editing');
    await go('Save'); expect(sent('PUT /api/me')[0].body).toMatchObject({ name: 'Asha Rao', headline: 'Sells well', website: 'https://asha.test', intent: 'Hiring', bio: 'Ten years in sales', location: 'Pune', interests: ['a', 'b', 'c'] }); screen.getByLabelText('Edit');
  });
  test('contact sharing: the sign-in email is never saved unless they touch it', async () => {
    await open(ME, { 'GET /api/contact-sharing/settings': ok({ mode: 'ask', phone: null, contact_email: null, auto_share_phone: false, auto_share_email: false, login_email: ME.email }), 'PUT /api/contact-sharing/settings': ok({ mode: 'ask', phone: '+919999999999', contact_email: null, auto_share_phone: false, auto_share_email: false }) });
    await tab('Profile'); await go('Contact sharing'); type('Phone number', '+919999999999'); await go('Save');
    expect(sent('PUT /api/contact-sharing/settings')[0].body).toEqual({ mode: 'ask', phone: '+919999999999', auto_share_phone: false, auto_share_email: false });
  });
  test('in a chat, the icons at the top ask for a phone number or email, then call once it is shared', async () => {
    let list = [];
    const { Linking } = require('react-native'), opened = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'GET /api/contact-requests/c1': () => ok(list), 'POST /api/contact-requests/c1': () => { list = [{ id: 'r1', direction: 'outgoing', status: 'auto_shared', want_phone: true, granted_phone: true, shared: { phone: '+49 30 555' }, created_at: new Date().toISOString() }]; return ok({ ok: true }); } });
    await tab('Chats'); await act(async () => { fireEvent.press(screen.getByText('Ben Ode')); }); await settle();
    await go('Ask for Ben’s email address'); expect(screen.getByLabelText('Email address').props.accessibilityState.checked).toBe(true); await go('Close');
    await go('Ask for Ben’s phone number'); await go('Send request');
    expect(sent('POST /api/contact-requests/c1')[0].body).toEqual({ fields: ['phone'] });
    await go('Call Ben'); expect(opened).toHaveBeenCalledWith('tel:+4930555');
    opened.mockRestore();
  });
  test('a picture is sent from the + menu, and a failed one can be sent again', async () => {
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'POST /api/messages/c1/picture': no(500, { error: 'Internal server error' }) });
    await tab('Chats'); await act(async () => { fireEvent.press(screen.getByText('Ben Ode')); }); await settle();
    require('expo-image-picker').launchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///desk.jpg', mimeType: 'image/jpeg' }] });
    await go('More to send'); await go('Send a picture'); await settle(); screen.getByLabelText('Picture you sent'); screen.getByText('Not sent. Tap to try again.');
    answers['POST /api/messages/c1/picture'] = ok({ id: 'm9', text: '📷 Photo', image: 'https://img.test/desk.jpg' }); await go('Not sent. Try again');
    expect(sent('POST /api/messages/c1/picture')).toHaveLength(2); expect(sent('POST /api/messages/c1')).toHaveLength(0); expect(screen.queryByText(/Not sent/)).toBeNull();
    await go('Picture you sent'); await go('Close picture');
  });
  test('a notification tapped while the app was closed opens its chat', async () => {
    mockTap.data = { screen: 'ChatDetail', connectionId: 'c1' };
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'GET /api/messages/c1': ok([{ id: 'm1', from: 'ben', text: 'See you at ten', created_at: new Date().toISOString() }]) });
    await settle(); expect(screen.getByText('See you at ten')).toBeTruthy();
  });
  test('a picture in the chat is asked for with the sign-in, small first and whole when opened', async () => {
    const image = '/api/messages/c1/picture/m5';
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'GET /api/messages/c1': ok([{ id: 'm5', from: 'ben', text: '📷 Photo', image, created_at: new Date().toISOString() }]) });
    await tab('Chats'); await act(async () => { fireEvent.press(screen.getByText('Ben Ode')); }); await settle();
    const { Image } = require('react-native'), shown = () => screen.UNSAFE_getAllByType(Image).map(i => i.props.source).filter(x => x?.uri?.includes(image));
    expect(shown()).toEqual([{ uri: expect.stringMatching(/m5\?size=small$/), headers: { Authorization: expect.stringMatching(/^Bearer ./) } }]);
    await go('Picture from Ben'); await settle(); expect(shown().some(x => x.uri.endsWith(image))).toBe(true);
  });
  test('unmatching from a chat asks first, deletes it and goes back to the list', async () => {
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'DELETE /api/connections/c1': ok({ ok: true }) });
    await tab('Chats'); await act(async () => { fireEvent.press(screen.getByText('Ben Ode')); }); await settle();
    await go('More options: unmatch, report or block'); await go('Unmatch and delete chat'); expect(sent('DELETE /api/connections/c1')).toHaveLength(0);
    await go('Unmatch and delete'); expect(sent('DELETE /api/connections/c1')).toHaveLength(1);
    expect(screen.queryByLabelText('More options: unmatch, report or block')).toBeNull();
  });
  test('in a chat, a request for contact details is answered from the card', async () => {
    let state = { id: 'r1', direction: 'incoming', status: 'pending', want_phone: true, want_email: true, created_at: new Date().toISOString() };
    await open(ME, { 'GET /api/connections/c1': ok({ connection: { id: 'c1' }, user: BEN, icebreakers: [] }), 'GET /api/contact-requests/c1': () => ok([state]), 'POST /api/contact-requests/r1/respond': () => { state = { ...state, status: 'approved', granted_email: true }; return ok({ ok: true }); } });
    await tab('Chats'); await act(async () => { fireEvent.press(screen.getByText('Ben Ode')); }); await settle(); screen.getByText('Ben asked for your phone number and email address');
    await go('Share my phone number'); await go('Share'); expect(sent('POST /api/contact-requests/r1/respond')[0].body).toEqual({ action: 'approve', fields: ['email'] }); screen.getByText('You shared your email address');
  });
  test('connecting an account: work email with a code; the last one can’t be removed', async () => {
    const none = { enabled: true, connected: false }; let acc = { linkedin: none, github: none, work_email: none }, one = false;
    await open(ME, { 'GET /api/connected-accounts': () => ok({ enabled: true, accounts: acc, keep_one: one }), 'POST /api/work-email/start': ok({ ok: true }), 'POST /api/work-email/confirm': () => { acc = { ...acc, work_email: { enabled: true, connected: true, email: 'asha@firm.test', show_domain: false } }; one = true; return ok({ ok: true }); } });
    await tab('Profile'); expect(screen.queryByText('GitHub')).toBeNull(); await act(async () => { fireEvent.press(screen.getAllByLabelText('Connect').pop()); }); await settle();
    type('Company or university email', 'asha@firm.test'); await go('Continue'); type('6-digit code', '123456'); await go('Confirm');
    expect(sent('POST /api/work-email/confirm')[0].body).toEqual({ code: '123456' }); screen.getByText('asha@firm.test'); expect(screen.getByLabelText('Disconnect').props.accessibilityState.disabled).toBe(true);
  });
});
