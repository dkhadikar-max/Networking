import React, { useEffect } from 'react';
import { View, Text, ActivityIndicator, Platform } from 'react-native';
import { NavigationContainer, DefaultTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator }    from '@react-navigation/stack';
import { useSafeAreaInsets }       from 'react-native-safe-area-context';
import * as Notifications          from 'expo-notifications';

import { useAuth }           from '../context/AuthContext';
import BYNLogo               from '../components/BYNLogo';
import VerifyEmailScreen     from '../screens/VerifyEmailScreen';
import LoginScreen           from '../screens/LoginScreen';
import SignupScreen          from '../screens/SignupScreen';
import ForgotPasswordScreen  from '../screens/ForgotPasswordScreen';
import ResetPasswordScreen   from '../screens/ResetPasswordScreen';
import ProfileCompleteScreen from '../screens/ProfileCompleteScreen';
import DiscoverScreen        from '../screens/DiscoverScreen';
import LikesScreen           from '../screens/LikesScreen';
import ChatListScreen        from '../screens/ChatListScreen';
import ChatScreen            from '../screens/ChatScreen';
import PriorityScreen        from '../screens/PriorityScreen';
import ProfileScreen         from '../screens/ProfileScreen';
import UserProfileScreen     from '../screens/UserProfileScreen';
import SettingsScreen        from '../screens/SettingsScreen';
import SupportScreen         from '../screens/SupportScreen';
import TermsScreen           from '../screens/TermsScreen';
import PrivacyScreen         from '../screens/PrivacyScreen';
import { C }                 from '../utils/theme';

const Tab   = createBottomTabNavigator();
const Stack = createStackNavigator();
const Auth  = createStackNavigator();

const navigationRef = createNavigationContainerRef();

const navTheme = {
  ...DefaultTheme,                      // preserves fonts.regular/medium/bold/heavy
  dark: false,
  colors: {
    ...DefaultTheme.colors,
    primary:      C.primary,
    background:   C.bg,
    card:         C.card,
    text:         C.text,
    border:       C.border,
    notification: C.primary,
  },
};

function TabIcon({ name, focused }) {
  const icons = { Discover: '⬡', Likes: '♡', Chat: '◎', Profile: '◈' };
  return (
    <Text style={{ fontSize: 20, color: focused ? C.primary : C.dim }}>
      {icons[name] || '•'}
    </Text>
  );
}

function TabLabel({ name, focused }) {
  return (
    <Text style={{
      fontSize: 10, letterSpacing: 0.4,
      color: focused ? C.primary : C.dim,
      marginBottom: 2, fontWeight: focused ? '600' : '400',
    }}>
      {name}
    </Text>
  );
}

function LogoHeader() {
  return <BYNLogo size={28} />;
}

const stackScreenOptions = {
  headerStyle:        { backgroundColor: C.card, elevation: 0, shadowOpacity: 0.06 },
  headerTintColor:    C.primary,
  headerTitleStyle:   { color: C.text, fontSize: 17, fontWeight: '600' },
  animationEnabled:   true,
};

// Settings and what it links to. Shared by every signed-in stack: someone who can't verify their email or finish
// their profile must still be able to sign out or delete their account.
function settingsScreens(options = {}) {
  return (
    <>
      <Stack.Screen name="Settings" component={SettingsScreen} options={{ ...options, title: 'Settings' }} />
      <Stack.Screen name="Support"  component={SupportScreen}  options={{ ...options, title: 'Support' }} />
      <Stack.Screen name="Terms"    component={TermsScreen}    options={{ ...options, title: 'Terms & Conditions' }} />
      <Stack.Screen name="Privacy"  component={PrivacyScreen}  options={{ ...options, title: 'Privacy Policy' }} />
    </>
  );
}

function DiscoverStack() {
  return (
    <Stack.Navigator screenOptions={stackScreenOptions}>
      <Stack.Screen name="DiscoverMain" component={DiscoverScreen}    options={{ headerShown: false }} />
      <Stack.Screen name="UserProfile"  component={UserProfileScreen} options={{ title: 'Profile' }} />
      <Stack.Screen name="ChatScreen"   component={ChatScreen}        options={{ title: 'Chat' }} />
    </Stack.Navigator>
  );
}

function LikesStack() {
  return (
    <Stack.Navigator screenOptions={stackScreenOptions}>
      <Stack.Screen name="LikesList"   component={LikesScreen}       options={{ headerShown: false }} />
      <Stack.Screen name="UserProfile" component={UserProfileScreen} options={{ title: 'Profile' }} />
    </Stack.Navigator>
  );
}

function ChatStack() {
  return (
    <Stack.Navigator screenOptions={stackScreenOptions}>
      <Stack.Screen
        name="ChatList"
        component={ChatListScreen}
        options={{
          headerShown: true,
          headerLeft:  () => <View style={{ paddingLeft: 16 }}><LogoHeader /></View>,
          headerTitle: () => null,
        }}
      />
      <Stack.Screen name="ChatDetail"       component={ChatScreen}        options={{ title: 'Chat' }} />
      <Stack.Screen name="UserProfile"      component={UserProfileScreen} options={{ title: 'Profile' }} />
      <Stack.Screen name="PriorityMessages" component={PriorityScreen}   options={{ title: 'Priority' }} />
    </Stack.Navigator>
  );
}

function ProfileStack() {
  return (
    <Stack.Navigator screenOptions={stackScreenOptions}>
      <Stack.Screen name="ProfileMain" component={ProfileScreen}  options={{ title: 'My Profile' }} />
      {settingsScreens()}
    </Stack.Navigator>
  );
}

function MainTabs() {
  const insets = useSafeAreaInsets();
  // On iPhone X+ the home indicator sits below the tab bar.
  // We add the bottom safe-area inset so nothing is clipped.
  const tabBarHeight   = 52 + insets.bottom;
  const tabBarPadding  = Math.max(6, insets.bottom);

  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarIcon:  ({ focused }) => <TabIcon  name={route.name} focused={focused} />,
        tabBarLabel: ({ focused }) => <TabLabel name={route.name} focused={focused} />,
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopWidth:  1,
          borderTopColor:  'rgba(0,0,0,0.06)',
          height:          tabBarHeight,
          paddingBottom:   tabBarPadding,
          paddingTop:      6,
          shadowColor:     '#000',
          shadowOpacity:   0.06,
          shadowRadius:    8,
          shadowOffset:    { width: 0, height: -2 },
          elevation:       8,
        },
      })}>
      <Tab.Screen name="Discover" component={DiscoverStack} />
      <Tab.Screen name="Likes"    component={LikesStack} />
      <Tab.Screen name="Chat"     component={ChatStack} />
      <Tab.Screen name="Profile"  component={ProfileStack} />
    </Tab.Navigator>
  );
}

function AuthStack() {
  return (
    <Auth.Navigator screenOptions={{ headerShown: false }}>
      <Auth.Screen name="Login"          component={LoginScreen} />
      <Auth.Screen name="Signup"         component={SignupScreen} />
      <Auth.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <Auth.Screen name="ResetPassword"  component={ResetPasswordScreen} />
    </Auth.Navigator>
  );
}

function ProfileSetupStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="ProfileComplete" component={ProfileCompleteScreen} />
      <Stack.Screen name="ProfileForSetup" component={ProfileScreen}
        options={{ headerShown: true, ...stackScreenOptions, title: 'Add Photos' }}
      />
      {settingsScreens({ headerShown: true, ...stackScreenOptions })}
    </Stack.Navigator>
  );
}

function VerifyStack() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} />
      {settingsScreens({ headerShown: true, ...stackScreenOptions })}
    </Stack.Navigator>
  );
}

export default function AppNavigator() {
  const { token, user, ready, emailVerified } = useAuth();

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(response => {
      const screen = response.notification.request.content.data?.screen;
      if (!screen || !navigationRef.isReady()) return;
      // ProfileComplete: AppNavigator's gate already routes there — no action needed.
      // Chat/ChatDetail/PriorityMessages all live under the Chat tab.
      if (screen === 'Chat' || screen === 'ChatDetail' || screen === 'PriorityMessages') {
        navigationRef.navigate('Chat');
      }
    });
    return () => sub.remove();
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator color={C.primary} size="large" />
      </View>
    );
  }

  if (!token) {
    return (
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <AuthStack />
      </NavigationContainer>
    );
  }

  // Gate 1: email must be verified before anything else
  if (!emailVerified) {
    return (
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <VerifyStack />
      </NavigationContainer>
    );
  }

  // Gate 2: must have at least 1 photo before discovering
  const hasPhoto = (user?.photos?.length ?? 0) >= 1;
  if (!hasPhoto) {
    return (
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <ProfileSetupStack />
      </NavigationContainer>
    );
  }

  // Matches the server's isProfileComplete()/web's ME.is_profile_complete exactly - no
  // score-only fallback. A no-photo, score>=70 user is NOT complete (A13); the old fallback
  // here let them past this gate anyway, only to hit a 403 on their first swipe/connect.
  const profileComplete = user?.is_profile_complete === true;

  // Gate 3: profile must be complete
  if (!profileComplete) {
    return (
      <NavigationContainer ref={navigationRef} theme={navTheme}>
        <ProfileSetupStack />
      </NavigationContainer>
    );
  }

  return (
    <NavigationContainer ref={navigationRef} theme={navTheme}>
      <MainTabs />
    </NavigationContainer>
  );
}
