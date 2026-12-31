import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import api from './api';
import { read, TOKEN } from './storage';

// Opens the phone's own photo picker, which needs no permission. Returns null when the person changes their mind.
export async function pickPhoto() {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [3, 4], quality: 0.7 });
  return r.canceled ? null : r.assets[0];
}

// A picture for a chat: the whole of it, not cropped like a profile photo.
export async function pickPicture() {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
  return r.canceled ? null : r.assets[0];
}

const AS_FILE = { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 };
async function formOf(field, asset, form = new FormData()) {
  const type = ['image/png', 'image/webp'].includes(asset.mimeType) ? asset.mimeType : 'image/jpeg', name = `photo.${type.split('/')[1].replace('jpeg', 'jpg')}`;
  if (Platform.OS === 'web') form.append(field, await (await fetch(asset.uri)).blob(), name);
  else form.append(field, { uri: asset.uri, name, type });
  return form;
}

export async function sendPicture(chatId, asset) {
  return (await api.post(`/api/messages/${chatId}/picture`, await formOf('picture', asset), AS_FILE)).data;
}

// `replace`: the address of the photo this one takes the place of.
export async function uploadPhoto(asset, replace) {
  const form = new FormData();
  if (replace) form.append('replace', replace);
  return (await api.post('/api/me/photos', await formOf('photo', asset, form), AS_FILE)).data;
}

// `small`: the size shown in the chat, not the whole picture.
// A chat picture's address is opened only for the two people in the chat, so the sign-in goes with it.
export async function pictureSource(address, small) {
  return address.startsWith('/') ? { uri: api.defaults.baseURL + address + (small ? '?size=small' : ''), headers: { Authorization: `Bearer ${await read(TOKEN)}` } } : { uri: address };
}
