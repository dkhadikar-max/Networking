import React from 'react';
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';
import { C } from '../utils/theme';

// The website's icons (frontend/components/ui/BynIcons.tsx), drawn natively.
const draw = (size, color, width, children) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">{children}</Svg>
);
const icon = (body, w = 1.9) => ({ size = 22, color = C.text, width = w, active = false }) => draw(size, color, width, body(color, active));

export const IconDiscover = icon((c, on) => <><Circle cx="11" cy="11" r="7.5" fill={on ? c : 'none'} /><Line x1="16.6" y1="16.6" x2="21" y2="21" strokeWidth={on ? 2.6 : 1.9} /><Circle cx="11" cy="11" r={on ? 3 : 2} fill={on ? '#fff' : c} stroke="none" /></>);
export const IconChat = icon((c, on) => <><Path d="M7 4h10a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H9l-4.5 3.5A.5.5 0 0 1 3.7 20V7a3 3 0 0 1 3-3z" fill={on ? c : 'none'} /><Line x1="8" y1="9" x2="16" y2="9" stroke={on ? '#fff' : c} /><Line x1="8" y1="12.5" x2="13.5" y2="12.5" stroke={on ? '#fff' : c} /></>);
export const IconProfile = icon((c, on) => <><Circle cx="12" cy="8" r="4" fill={on ? c : 'none'} /><Path d="M5 20v-1a7 7 0 0 1 14 0v1" fill={on ? c : 'none'} /></>);
export const IconFilters = icon(c => <><Line x1="4" y1="7" x2="20" y2="7" /><Circle cx="9" cy="7" r="2.4" fill="#fff" /><Line x1="4" y1="17" x2="20" y2="17" /><Circle cx="15" cy="17" r="2.4" fill="#fff" /></>);
export const IconBack = icon(() => <Polyline points="15 18 9 12 15 6" />, 2.3);
export const IconNext = icon(() => <Polyline points="9 18 15 12 9 6" />, 2.3);
export const IconClose = icon(() => <><Line x1="18" y1="6" x2="6" y2="18" /><Line x1="6" y1="6" x2="18" y2="18" /></>, 2.2);
export const IconCheck = icon(() => <Polyline points="5 12.5 10 17.5 19 7" />, 2.6);
export const IconPin = icon(() => <><Path d="M12 2.5a6.5 6.5 0 0 0-6.5 6.5c0 4.8 6.5 12.5 6.5 12.5s6.5-7.7 6.5-12.5a6.5 6.5 0 0 0-6.5-6.5z" /><Circle cx="12" cy="9" r="2.25" /></>);
export const IconTrust = icon(() => <><Path d="M12 2.5L4.5 5.5v6.2c0 5.2 3.2 9.8 7.5 11 4.3-1.2 7.5-5.8 7.5-11V5.5L12 2.5z" /><Polyline points="9 11.5 11 13.5 15.5 9" /></>);
export const IconSend = icon(() => <><Line x1="21" y1="3" x2="10.5" y2="13.5" /><Polygon points="21 3 14.5 21 10.5 13.5 3 9.5 21 3" /></>);
export const IconCamera = icon(() => <><Path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><Circle cx="12" cy="13.3" r="3.6" /></>);
export const IconMail = icon(() => <><Path d="M4.5 5h15a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" /><Path d="M3 7l9 6.5L21 7" /></>);
export const IconHeart = icon((c, on) => <Path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" fill={on ? c : 'none'} />);
export const IconMore = icon(c => <><Circle cx="5" cy="12" r="1.6" fill={c} /><Circle cx="12" cy="12" r="1.6" fill={c} /><Circle cx="19" cy="12" r="1.6" fill={c} /></>);
export const IconBell = icon(() => <><Path d="M18 8.5a6 6 0 0 0-12 0c0 6.5-2.5 8-2.5 8h17S18 15 18 8.5" /><Path d="M13.8 20a2 2 0 0 1-3.6 0" /></>);
export const IconPhone = icon(() => <Path d="M21 16.5v3a2 2 0 0 1-2.2 2A18.5 18.5 0 0 1 2.5 5.2 2 2 0 0 1 4.5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 1.900.7 2.800a2 2 0 0 1-.5 2.100L8.500 10.900a15 15 0 0 0 5 5l1.300-1.300a2 2 0 0 1 2.100-.5c.9.3 1.800.600 2.800.700a2 2 0 0 1 1.300 1.700z" />);
export const IconPlus = icon(() => <><Line x1="12" y1="5" x2="12" y2="19" /><Line x1="5" y1="12" x2="19" y2="12" /></>, 2.3);
export const IconBolt = icon((c, on) => <Path d="M13 2.500L4.500 13.500H11l-1 8 8.500-11H12z" fill={on ? c : 'none'} />);
export const IconCircles = icon((c, on) => <><Circle cx="12" cy="7.500" r="4" fill={on ? c : 'none'} /><Circle cx="7" cy="16" r="4" fill={on ? c : 'none'} /><Circle cx="17" cy="16" r="4" fill={on ? c : 'none'} /></>);
export const IconSpark = ({ size = 16, color = C.primary }) => <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M12 2.5c0 4.5 4.5 9.5 9.5 9.5-5 0-9.5 5-9.5 9.5 0-4.5-4.5-9.5-9.5-9.5 5 0 9.5-5 9.5-9.5z" fill={color} /></Svg>;
export const IconLinkedIn = ({ size = 20, color = '#0A66C2' }) => <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}><Path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" /><Rect x="2" y="9" width="4" height="12" /><Circle cx="4" cy="4" r="2" /></Svg>;
export const IconGoogle = ({ size = 20 }) => (
  <Svg width={size} height={size} viewBox="0 0 48 48">
    <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </Svg>
);
