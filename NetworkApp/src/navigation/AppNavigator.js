import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator, TransitionPresets } from '@react-navigation/stack';
import * as Notifications from 'expo-notifications';
import { useAuth } from '../context/AuthContext';
import WelcomeScreen from '../screens/WelcomeScreen';
import { CodeScreen, JoinScreen, SignInScreen } from '../screens/EmailScreens';
import JoinFlow from '../screens/join/JoinFlow';
import DiscoverScreen from '../screens/discover/DiscoverScreen';
import PersonScreen from '../screens/PersonScreen';
import ChatsScreen from '../screens/chat/ChatsScreen';
import ChatScreen from '../screens/chat/ChatScreen';
import MeScreen from '../screens/MeScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconChat, IconDiscover, IconProfile } from '../ui/icons';
import { C, F } from '../utils/theme';

const Tab = createBottomTabNavigator(), Stack = createStackNavigator();
const nav = createNavigationContainerRef();
const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: C.primary, background: C.bg, card: C.bg, text: C.text, border: C.border } };
const slide = { headerShown: false, ...TransitionPresets.SlideFromRightIOS };
const tab = Icon => ({ tabBarIcon: ({ focused, color }) => <Icon size={25} color={color} active={focused} /> });

function Tabs() {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tab.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: C.primary, tabBarInactiveTintColor: C.dim, tabBarLabelStyle: { fontFamily: F.semi, fontSize: 12, lineHeight: 16 }, tabBarIconStyle: { height: 28 }, tabBarStyle: { borderTopColor: C.border, elevation: 0, height: 70 + bottom, paddingTop: 7, paddingBottom: 9 + bottom }, tabBarHideOnKeyboard: true }}>
      <Tab.Screen name="Discover" component={DiscoverScreen} options={tab(IconDiscover)} />
      <Tab.Screen name="Chats" component={ChatsScreen} options={tab(IconChat)} />
      <Tab.Screen name="Profile" component={MeScreen} options={tab(IconProfile)} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { token, user } = useAuth();
  const joined = user?.onboarding_stage === 'complete';

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const sub = Notifications.addNotificationResponseReceivedListener(r => {
      const to = r.notification.request.content.data?.screen;
      if (nav.isReady() && joined && ['Chat', 'ChatDetail', 'PriorityMessages'].includes(to)) nav.navigate('Tabs', { screen: 'Chats' });
    });
    return () => sub.remove();
  }, [joined]);

  return (
    <NavigationContainer ref={nav} theme={theme}>
      <Stack.Navigator screenOptions={slide}>
        {!token ? (
          <>
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="Join" component={JoinScreen} />
            <Stack.Screen name="SignIn" component={SignInScreen} />
            <Stack.Screen name="Code" component={CodeScreen} />
          </>
        ) : !joined ? <Stack.Screen name="JoinFlow" component={JoinFlow} /> : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} />
            <Stack.Screen name="Person" component={PersonScreen} />
            <Stack.Screen name="Chat" component={ChatScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
