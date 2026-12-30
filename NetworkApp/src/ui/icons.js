import React from 'react';
import Svg, { Circle, Line, Path, Polygon, Polyline } from 'react-native-svg';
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
export const IconSpark = ({ size = 16, color = C.primary }) => <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M12 2.5c0 4.5 4.5 9.5 9.5 9.5-5 0-9.5 5-9.5 9.5 0-4.5-4.5-9.5-9.5-9.5 5 0 9.5-5 9.5-9.5z" fill={color} /></Svg>;
// The logo: three people, joined.
export const Logo = ({ size = 40 }) => (
  <Svg width={size} height={size} viewBox="0 0 64 64">
    <Path d="M15 0h34a15 15 0 0 1 15 15v34a15 15 0 0 1-15 15H15A15 15 0 0 1 0 49V15A15 15 0 0 1 15 0z" fill={C.primary} />
    <Path d="M22.4 22.4v19.2M22.4 22.4L41.5 32M22.4 41.6L41.5 32" stroke="#fff" strokeWidth="1.8" />
    <Circle cx="22.4" cy="22.4" r="4.8" fill="#fff" /><Circle cx="22.4" cy="22.4" r="2.8" fill="#14B8A6" />
    <Circle cx="22.4" cy="41.6" r="4.8" fill="#fff" /><Circle cx="22.4" cy="41.6" r="2.8" fill={C.apricot} />
    <Circle cx="41.5" cy="32" r="6.4" fill="#fff" /><Circle cx="41.5" cy="32" r="3.8" fill="#14B8A6" />
  </Svg>
);
