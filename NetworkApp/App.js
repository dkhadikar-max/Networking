import React, { Component } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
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

class Guard extends Component {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error) { console.error('[app]', error); }
  render() {
    return this.state.broken
      ? <Empty title="Something went wrong" text="The app hit a problem. Your account and messages are safe." action="Start again" onPress={() => this.setState({ broken: false })} />
      : this.props.children;
  }
}

function Root() {
  const { ready } = useAuth();
  const [loaded, failed] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold, Figtree_700Bold, Figtree_800ExtraBold });
  return ready && (loaded || failed) ? <><AppNavigator /><Messages /></> : <Loading />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <View style={{ flex: 1, backgroundColor: C.bg }}><Guard><AuthProvider><Root /></AuthProvider></Guard></View>
    </SafeAreaProvider>
  );
}
