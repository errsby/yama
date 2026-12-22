import { expect, test } from 'bun:test';
import { detectPhone } from './platformGate';
import type { PlatformEnv } from './platformGate';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipadSafari:
    'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipadDesktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  androidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  desktopChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  yamaShell:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 YamaApp/1.0',
};

const touchPhone = { maxTouchPoints: 5, coarsePointer: true, hover: false, screenWidth: 390, screenHeight: 844, capacitor: false };
const touchTablet = { maxTouchPoints: 5, coarsePointer: true, hover: false, screenWidth: 820, screenHeight: 1180, capacitor: false };
const desktop = { maxTouchPoints: 0, coarsePointer: false, hover: true, screenWidth: 1512, screenHeight: 982, capacitor: false };
const env = (userAgent: string, rest: Omit<PlatformEnv, 'userAgent'>): PlatformEnv => ({ userAgent, ...rest });

test('iPhone Safari is a phone', () => {
  expect(detectPhone(env(UA.iphoneSafari, touchPhone))).toEqual({ phone: true, platform: 'ios' });
});

test('iPhone in landscape is still a phone (screen short side, not viewport)', () => {
  expect(detectPhone(env(UA.iphoneSafari, { ...touchPhone, screenWidth: 844, screenHeight: 390 }))).toEqual({ phone: true, platform: 'ios' });
});

test('iPad Safari is not a phone', () => {
  expect(detectPhone(env(UA.ipadSafari, touchTablet))).toEqual({ phone: false });
});

test('iPadOS desktop-mode Safari (a Mac with touch) is not a phone', () => {
  expect(detectPhone(env(UA.ipadDesktop, touchTablet))).toEqual({ phone: false });
  // Even an iPad mini-sized screen
  expect(detectPhone(env(UA.ipadDesktop, { ...touchTablet, screenWidth: 744, screenHeight: 1133 }))).toEqual({ phone: false });
});

test('Android phone is a phone', () => {
  expect(detectPhone(env(UA.androidPhone, { ...touchPhone, screenWidth: 412, screenHeight: 915 }))).toEqual({ phone: true, platform: 'android' });
});

test('Android tablet is not a phone', () => {
  expect(detectPhone(env(UA.androidTablet, { ...touchTablet, screenWidth: 800, screenHeight: 1280 }))).toEqual({ phone: false });
});

test('desktop Chrome is not a phone, even in a narrow window', () => {
  expect(detectPhone(env(UA.desktopChrome, desktop))).toEqual({ phone: false });
  expect(detectPhone(env(UA.desktopChrome, { ...desktop, screenWidth: 390, screenHeight: 844 }))).toEqual({ phone: false });
});

test('the YamaApp shell and Capacitor are never gated', () => {
  expect(detectPhone(env(UA.yamaShell, touchPhone))).toEqual({ phone: false });
  expect(detectPhone(env(UA.iphoneSafari, { ...touchPhone, capacitor: true }))).toEqual({ phone: false });
});

test('an unknown touch-only device with a small screen is a phone; a large one is not', () => {
  const ua = 'Mozilla/5.0 (Mobile; rv:48.0) Gecko/48.0 Firefox/48.0 KAIOS/2.5';
  expect(detectPhone(env(ua, touchPhone))).toEqual({ phone: true, platform: 'other' });
  expect(detectPhone(env(ua, touchTablet))).toEqual({ phone: false });
  expect(detectPhone(env(ua, { ...touchPhone, hover: true }))).toEqual({ phone: false });
});
