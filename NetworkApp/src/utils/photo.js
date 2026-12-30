import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import api from './api';

// Opens the phone's own photo picker, which needs no permission. Returns null when the person changes their mind.
export async function pickPhoto() {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [3, 4], quality: 0.7 });
  return r.canceled ? null : r.assets[0];
}

// `replace`: the address of the photo this one takes the place of.
export async function uploadPhoto(asset, replace) {
  const form = new FormData();
  if (replace) form.append('replace', replace);
  const type = ['image/png', 'image/webp'].includes(asset.mimeType) ? asset.mimeType : 'image/jpeg', name = `photo.${type.split('/')[1].replace('jpeg', 'jpg')}`;
  if (Platform.OS === 'web') form.append('photo', await (await fetch(asset.uri)).blob(), name);
  else form.append('photo', { uri: asset.uri, name, type });
  return (await api.post('/api/me/photos', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 })).data;
}
