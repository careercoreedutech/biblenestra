import { isDarkScheme } from '../design/palette'; // Black theme: inverted chips turn orange
// PARTNER CURRENCY (R5 item 11): the display-currency choice and the live rates for the Partner dashboards.
//   useFxRates()               GET /portfolio/fx (the rates the server holds; never hard-coded in the app)
//   useDisplayCurrency()       [currency, choose] — remembered per signed-in user on this device (AsyncStorage)
//   <CurrencyPicker value onChange />   NGN · USD · GBP · EUR
// The conversion itself is in ./currencyMath.js (pure, tested on the server side).
import React, { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useApi } from '../api/auth';
import { DISPLAY_CURRENCIES, DEFAULT_DISPLAY, moneyLine, totalLine, rateNote } from './currencyMath';
import { colors, fonts, radius } from '../theme';

const RATES_KEY = '/portfolio/fx';
let ratesMemo = null; // shared by every screen in this session; refreshed on each mount

/** The server's rate table: { fx, loaded, error }. fx = { base, rates, asOf, attribution, … } or null. */
export function useFxRates() {
  const api = useApi();
  const [fx, setFx] = useState(ratesMemo);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(!!ratesMemo);
  useEffect(() => {
    let alive = true;
    if (!api.online) { setLoaded(true); return undefined; }
    api.request('GET', RATES_KEY)
      .then((d) => { ratesMemo = d; if (alive) { setFx(d); setError(null); } })
      .catch((e) => { if (alive) setError(e); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [api.online]);
  return { fx, error, loaded };
}

const storageKey = (api) => `portfolio.displayCurrency.${(api && (api.clerkUserId || api.email)) || 'me'}`;

/** The chosen display currency, remembered for this user. Defaults to NGN (the currency the money is held in). */
export function useDisplayCurrency() {
  const api = useApi();
  const key = storageKey(api);
  const [cur, setCur] = useState(DEFAULT_DISPLAY);
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(key)
      .then((v) => { if (alive && DISPLAY_CURRENCIES.includes(v)) setCur(v); })
      .catch(() => { /* storage can be unavailable: NGN is the default */ });
    return () => { alive = false; };
  }, [key]);
  const choose = useCallback((c) => {
    if (!DISPLAY_CURRENCIES.includes(c)) return;
    setCur(c);
    AsyncStorage.setItem(key, c).catch(() => { /* best effort */ });
  }, [key]);
  return [cur, choose];
}

/** Everything a dashboard needs: the chosen currency, the rates, and formatters that convert each amount from its own currency. */
export function useMoney() {
  const { fx, loaded } = useFxRates();
  const [display, choose] = useDisplayCurrency();
  const rates = fx ? fx.rates : null;
  return {
    display,
    choose,
    loaded,
    fx,
    rates,
    // one stored amount in its own currency (default NGN)
    line: (minor, cur) => moneyLine(minor, cur || DEFAULT_DISPLAY, display, rates),
    // the total of rows like { currency, <key>: minor }
    total: (rows, key) => totalLine(rows, key, display, rates),
    note: rateNote(fx),
  };
}

/** The picker with the rate line under it. Shown only when a figure is converted (any non-NGN choice). */
export function MoneyBar({ money, style }) {
  return (
    <View style={[styles.bar, style]}>
      <Text style={styles.label}>Show money in</Text>
      <CurrencyPicker value={money.display} onChange={money.choose} />
      {money.display !== 'NGN' && money.note ? <Text style={styles.note}>{money.note}</Text> : null}
    </View>
  );
}

/** Four pills: NGN, USD, GBP, EUR. The selected one is filled. */
export function CurrencyPicker({ value, onChange, style }) {
  return (
    <View style={[styles.row, style]} accessibilityRole="radiogroup" accessibilityLabel="Show money in">
      {DISPLAY_CURRENCIES.map((c) => {
        const on = c === value;
        return (
          <Pressable
            key={c}
            onPress={() => onChange && onChange(c)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`Show money in ${c}`}
            style={[styles.pill, on && styles.pillOn]}
          >
            <Text style={[styles.pillText, on && styles.pillTextOn]}>{c}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, height: 32, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  pillOn: { backgroundColor: (isDarkScheme() ? colors.primary : colors.fg), borderColor: (isDarkScheme() ? colors.primary : colors.fg) },
  pillText: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.5, color: colors.muted, fontFamily: fonts.sans },
  pillTextOn: { color: (isDarkScheme() ? '#FFFFFF' : colors.surface) },
  bar: { marginTop: 4, marginBottom: 12, gap: 8 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: colors.muted, fontFamily: fonts.sans },
  note: { fontSize: 12, lineHeight: 17, color: colors.muted, fontFamily: fonts.sans },
});
