import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { createNavigationContainerRef, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator, TransitionPresets } from '@react-navigation/stack';
import * as Notifications from 'expo-notifications';
import { useAuth } from '../context/AuthContext';
import { countBadges, onBadges } from '../utils/badges';
import { thingsLeft } from '../utils/words';
import WelcomeScreen from '../screens/WelcomeScreen';
import { CodeScreen, ForgotScreen, JoinScreen, SignInScreen } from '../screens/EmailScreens';
import JoinFlow from '../screens/join/JoinFlow';
import DiscoverScreen from '../screens/discover/DiscoverScreen';
import PersonScreen from '../screens/PersonScreen';
import ChatsScreen from '../screens/chat/ChatsScreen';
import ChatScreen from '../screens/chat/ChatScreen';
import MeScreen from '../screens/MeScreen';
import CirclesScreen from '../screens/circles/CirclesScreen';
import { CircleScreen, FindCirclesScreen } from '../screens/circles/GroupScreens';
import LikesScreen from '../screens/connect/LikesScreen';
import NotificationsScreen from '../screens/connect/NotificationsScreen';
import PriorityScreen from '../screens/chat/PriorityScreen';
import EditProfileScreen from '../screens/me/EditProfileScreen';
import ContactSharingScreen from '../screens/me/ContactSharingScreen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconChat, IconCircles, IconDiscover, IconHeart, IconProfile } from '../ui/icons';
import { C, F } from '../utils/theme';

const Tab = createBottomTabNavigator(), Stack = createStackNavigator();
const nav = createNavigationContainerRef();
const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: C.primary, background: C.bg, card: C.bg, text: C.text, border: C.border } };
const slide = { headerShown: false, ...TransitionPresets.SlideFromRightIOS };
const Dotted = props => <View><IconProfile {...props} /><View style={{ position: 'absolute', top: -1, right: -2, width: 11, height: 11, borderRadius: 6, backgroundColor: C.apricot, borderWidth: 2, borderColor: '#fff' }} /></View>;
const tab = Icon => ({ tabBarIcon: ({ focused, color }) => <Icon size={25} color={color} active={focused} /> });

function Tabs() {
  const { bottom } = useSafeAreaInsets(), { user } = useAuth(), [badges, setBadges] = useState({ chats: 0, likes: 0 }), unfinished = thingsLeft(user) > 0;
  useEffect(() => { const off = onBadges(setBadges); countBadges(); return off; }, []);
  return (
    <Tab.Navigator screenOptions={{ headerShown: false, tabBarActiveTintColor: C.primary, tabBarInactiveTintColor: C.dim, tabBarLabelStyle: { fontFamily: F.semi, fontSize: 12, lineHeight: 16 }, tabBarIconStyle: { height: 28 }, tabBarStyle: { borderTopColor: C.border, elevation: 0, height: 70 + bottom, paddingTop: 7, paddingBottom: 9 + bottom }, tabBarHideOnKeyboard: true, tabBarBadgeStyle: { backgroundColor: C.primary, fontFamily: F.bold, fontSize: 11 } }}>
      <Tab.Screen name="Discover" component={DiscoverScreen} options={tab(IconDiscover)} />
      <Tab.Screen name="Circles" component={CirclesScreen} options={tab(IconCircles)} />
      <Tab.Screen name="Chats" component={ChatsScreen} options={{ ...tab(IconChat), tabBarBadge: badges.chats || undefined }} />
      <Tab.Screen name="Likes" component={LikesScreen} options={{ ...tab(IconHeart), title: 'Connect', tabBarBadge: badges.likes || undefined }} />
      <Tab.Screen name="Profile" component={MeScreen} options={{ ...tab(unfinished ? Dotted : IconProfile), tabBarAccessibilityLabel: unfinished ? 'Profile, not finished' : 'Profile' }} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { token, user } = useAuth();
  const joined = user?.onboarding_stage === 'complete';

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const sub = Notifications.addNotificationResponseReceivedListener(r => {
      if (!nav.isReady() || !joined) return;
      const { screen: to, connectionId, groupId, postId } = r.notification.request.content.data ?? {};
      if (to === 'Chat' || to === 'ChatDetail') { if (connectionId) nav.navigate('Chat', { id: connectionId }); else nav.navigate('Tabs', { screen: 'Chats' }); }
      else if (to === 'PriorityMessages') nav.navigate('Priority');
      else if (to === 'Circles') { if (groupId) nav.navigate('Circle', { id: groupId }); else nav.navigate(postId ? 'Notifications' : 'Tabs', postId ? undefined : { screen: 'Circles' }); }
      else if (to === 'LikedMe') nav.navigate('Tabs', { screen: 'Likes' });
      else if (to === 'ProfileComplete' || to === 'Profile') nav.navigate('Tabs', { screen: 'Profile' });
      else if (to === 'EditProfile') nav.navigate('EditProfile');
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
            <Stack.Screen name="Forgot" component={ForgotScreen} />
          </>
        ) : !joined ? <Stack.Screen name="JoinFlow" component={JoinFlow} /> : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} />
            <Stack.Screen name="Person" component={PersonScreen} />
            <Stack.Screen name="Chat" component={ChatScreen} getId={({ params }) => params?.id} />
            <Stack.Screen name="FindCircles" component={FindCirclesScreen} />
            <Stack.Screen name="Circle" component={CircleScreen} getId={({ params }) => params?.id} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="Priority" component={PriorityScreen} />
            <Stack.Screen name="EditProfile" component={EditProfileScreen} />
            <Stack.Screen name="ContactSharing" component={ContactSharingScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
