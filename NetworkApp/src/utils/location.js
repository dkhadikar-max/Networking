import * as Location from 'expo-location';

// About 1 km. The privacy policy and the Play Store data form both say we never collect an exact position,
// so it is rounded here, before it leaves the phone. (The server rounds the same way.)
const round = n => Math.round(n * 100) / 100;

// Asks for permission if needed. Returns { lat, lng }, or null if the member said no.
export async function getApproxPosition() {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') return null;
  const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
  return { lat: round(coords.latitude), lng: round(coords.longitude) };
}
