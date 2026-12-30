import React, { Component, useEffect } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_500Medium } from '@expo-google-fonts/figtree/500Medium';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { Figtree_800ExtraBold } from '@expo-google-fonts/figtree/800ExtraBold';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import AppNavigator from './src/navigation/AppNavigator';
import { Empty, Loading, Messages } from './src/ui';
import { C } from './src/utils/theme';

// The start-up logo stays until the first page is ready to take its place, so nobody sees a blank screen in between.
// It never waits longer than this, so a slow connection shows the loading circle rather than looking frozen.
const LONGEST_SPLASH = 5000;
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 350, fade: true });
const hideSplash = () => { SplashScreen.hideAsync().catch(() => {}); };

class Guard extends Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error) { hideSplash(); console.error('[app]', error); }
  render() {
    return this.state.broken
      ? <Empty title="Something went wrong" text="The app hit a problem. Your account and messages are safe." action="Start again" onPress={() => this.setState({ broken: false })} />
      : this.props.children;
  }
}

function Root() {
  const { ready } = useAuth();
  const [loaded, failed] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold, Figtree_700Bold, Figtree_800ExtraBold });
  const show = ready && (loaded || !!failed);
  useEffect(() => {
    if (show) { hideSplash(); return undefined; }
    const giveUp = setTimeout(hideSplash, LONGEST_SPLASH);
    return () => clearTimeout(giveUp);
  }, [show]);
  return show ? <><AppNavigator /><Messages /></> : <Loading />;
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <StatusBar style="dark" />
      <View style={{ flex: 1, backgroundColor: C.bg }}><Guard><AuthProvider><Root /></AuthProvider></Guard></View>
    </SafeAreaProvider>
  );
}
