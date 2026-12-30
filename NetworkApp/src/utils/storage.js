import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// The sign-in is kept in the phone's encrypted storage. The browser branch is only for previewing screens on a computer.
const web = Platform.OS === 'web';
export const read   = async key => (web ? globalThis.localStorage?.getItem(key) ?? null : SecureStore.getItemAsync(key));
export const write  = async (key, value) => (web ? globalThis.localStorage?.setItem(key, value) : SecureStore.setItemAsync(key, value));
export const remove = async key => (web ? globalThis.localStorage?.removeItem(key) : SecureStore.deleteItemAsync(key));
export const TOKEN = 'nw_tok', USER = 'nw_me';
