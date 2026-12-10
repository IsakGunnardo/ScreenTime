import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Field, FormError } from '@/components/Field';
import { Screen } from '@/components/Screen';
import { Body, Button, Card, H1 } from '@/components/ui';
import { api } from '@/lib/api';
import type { AiCheckOption, ChildSummary, SaveChore } from '@/lib/types';
import { colors, fonts, radius, space } from '@/theme';

const EMOJIS = [
  '🛏️', '🧸', '🧩', '📚', '🎒', '✏️', '📖', '🍴', '🍽️', '🧽', '🫧', '🧼',
  '🥕', '🧺', '👕', '👚', '🧹', '🚿', '👟', '🗑️', '♻️', '🪴', '🍂', '❄️',
  '📬', '🐾', '🐕', '🐈', '🚗', '🛒', '🎹', '⚽', '🦷', '🛁', '🪥', '⭐',
];
const MINUTES = [5, 10, 15, 20, 30, 45];
const GENERAL = 'general';

const EMPTY: SaveChore = { title: '', emoji: '⭐', hint: '', minutes: 10, requiresPhoto: false, aiCheck: undefined, childIds: [] };

/** Skapa (ingen param), utgå från förslag (?suggestion=index) eller ändra (?id=…). */
export default function ChoreFormScreen() {
  const { id, suggestion } = useLocalSearchParams<{ id?: string; suggestion?: string }>();
  const templates = useQuery({ queryKey: ['choreTemplates'], queryFn: api.choreTemplates, enabled: !!id });
  const suggestions = useQuery({ queryKey: ['choreSuggestions'], queryFn: api.choreSuggestions, staleTime: Infinity, enabled: suggestion != null });
  const kids = useQuery({ queryKey: ['kids'], queryFn: api.children });
  const checks = useQuery({ queryKey: ['aiChecks'], queryFn: api.aiChecks, staleTime: Infinity });

  let initial: SaveChore | undefined = EMPTY;
  if (id) {
    const t = templates.data?.find((c) => c.id === id);
    initial = t && { title: t.title, emoji: t.emoji, hint: t.hint ?? '', minutes: t.minutes, requiresPhoto: t.requiresPhoto, aiCheck: t.aiCheck, childIds: t.childIds };
  } else if (suggestion != null) {
    const s = suggestions.data?.[Number(suggestion)];
    initial = s && { title: s.title, emoji: s.emoji, hint: s.hint ?? '', minutes: s.minutes, requiresPhoto: s.requiresPhoto, aiCheck: s.aiCheck, childIds: [] };
  }

  if (!initial || !kids.data || !checks.data) {
    const missing = id && templates.isSuccess && !initial;
    return (
      <Screen back>
        {missing ? <Body>Uppdraget finns inte längre.</Body> : <ActivityIndicator color={colors.primary} />}
      </Screen>
    );
  }
  return <ChoreForm id={id} initial={initial} kids={kids.data} checks={checks.data} />;
}

function ChoreForm({ id, initial, kids, checks }: { id?: string; initial: SaveChore; kids: ChildSummary[]; checks: AiCheckOption[] }) {
  const qc = useQueryClient();
  const [v, setV] = useState<SaveChore>(initial);
  const set = <K extends keyof SaveChore>(k: K, val: SaveChore[K]) => setV((p) => ({ ...p, [k]: val }));

  const done = () => {
    qc.invalidateQueries({ queryKey: ['choreTemplates'] });
    router.back();
  };
  const save = useMutation({
    mutationFn: () => {
      const body: SaveChore = { ...v, hint: v.hint?.trim() || undefined, aiCheck: v.requiresPhoto ? v.aiCheck : undefined };
      return id ? api.updateChore(id, body) : api.addChore(body);
    },
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api.deleteChore(id!), onSuccess: done });

  const togglePhoto = (on: boolean) =>
    setV((p) => ({ ...p, requiresPhoto: on, aiCheck: on ? p.aiCheck ?? GENERAL : undefined }));
  const toggleKid = (kidId: string) =>
    set('childIds', v.childIds.includes(kidId) ? v.childIds.filter((k) => k !== kidId) : [...v.childIds, kidId]);

  // Visa även en symbol som inte finns i listan (t.ex. från ett förslag eller sparad tidigare).
  const emojiChoices = EMOJIS.includes(v.emoji) ? EMOJIS : [v.emoji, ...EMOJIS];
  const busy = save.isPending || remove.isPending;

  return (
    <Screen back>
      <View style={styles.preview}>
        <View style={styles.previewEmoji}><Text style={{ fontSize: 44 }}>{v.emoji}</Text></View>
        <H1 style={{ textAlign: 'center' }}>{v.title || (id ? 'Ändra uppdrag' : 'Nytt uppdrag')}</H1>
        <Body style={{ textAlign: 'center' }}>
          ⏱️ {v.minutes} min skärmtid · ⭐ {v.minutes * 5} XP · 🪙 {v.minutes * 2} mynt
        </Body>
      </View>

      <Field label="Vad ska göras?" value={v.title} onChangeText={(t) => set('title', t)} placeholder="T.ex. Hänga upp jackan" maxLength={60} />
      <Field
        label="Tips till barnet (valfritt)"
        value={v.hint}
        onChangeText={(t) => set('hint', t)}
        placeholder="T.ex. På kroken i hallen"
        maxLength={140}
        hint={v.aiCheck === GENERAL ? 'AI:n använder namnet och tipset för att bedöma bilden, så var gärna konkret.' : undefined}
      />

      <View style={{ gap: 6 }}>
        <Text style={styles.label}>Symbol</Text>
        <View style={styles.wrap}>
          {emojiChoices.map((e) => (
            <Pressable
              key={e}
              onPress={() => set('emoji', e)}
              accessibilityRole="radio"
              accessibilityState={{ selected: e === v.emoji }}
              style={[styles.emoji, e === v.emoji && styles.selected]}
            >
              <Text style={{ fontSize: 24 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={styles.label}>Skärmtid som belöning</Text>
        <View style={styles.wrap}>
          {MINUTES.map((m) => (
            <Pressable
              key={m}
              onPress={() => set('minutes', m)}
              accessibilityRole="radio"
              accessibilityState={{ selected: m === v.minutes }}
              style={[styles.chip, m === v.minutes && styles.selected]}
            >
              <Text style={[styles.chipText, m === v.minutes && { color: colors.primaryDeep }]}>{m} min</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Card style={{ gap: space(3) }}>
        <ToggleRow
          title="📸 Kräv foto som bevis"
          sub="Barnet fotar när uppdraget är klart."
          value={v.requiresPhoto}
          onChange={togglePhoto}
        />
        {v.requiresPhoto ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>🤖 AI-koll av bilden</Text>
            <View style={styles.wrap}>
              <Option label="Ingen" selected={!v.aiCheck} onPress={() => set('aiCheck', undefined)} />
              {checks.map((c) => (
                <Option key={c.key} label={c.label} selected={v.aiCheck === c.key} onPress={() => set('aiCheck', c.key)} />
              ))}
            </View>
            <Text style={styles.small}>AI:n ger råd till barnet och dig. Det är alltid du som godkänner.</Text>
          </View>
        ) : null}
      </Card>

      {kids.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>Vem gäller det?</Text>
          <View style={styles.wrap}>
            <Option label="Alla barn" selected={v.childIds.length === 0} onPress={() => set('childIds', [])} />
            {kids.map((k) => (
              <Option
                key={k.id}
                label={`${k.avatar} ${k.name}`}
                selected={v.childIds.includes(k.id)}
                onPress={() => toggleKid(k.id)}
              />
            ))}
          </View>
        </View>
      ) : null}

      <FormError message={save.error?.message ?? remove.error?.message} />
      <Button
        label={id ? 'Spara ändringar' : 'Lägg till uppdrag'}
        variant="mint"
        loading={save.isPending}
        disabled={!v.title.trim() || busy}
        onPress={() => save.mutate()}
      />
      {id ? (
        <Button
          label="Ta bort uppdraget"
          icon="🗑️"
          variant="danger"
          loading={remove.isPending}
          disabled={busy}
          onPress={() => confirmDelete(v.title, () => remove.mutate())}
        />
      ) : null}
    </Screen>
  );
}

function ToggleRow({ title, sub, value, onChange }: { title: string; sub: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
      <View style={{ flex: 1 }}>
        <Text style={styles.label}>{title}</Text>
        <Text style={styles.small}>{sub}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.mint, false: colors.line }}
        thumbColor="#fff"
        accessibilityLabel={title}
      />
    </View>
  );
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      style={[styles.chip, selected && styles.selected]}
    >
      <Text style={[styles.chipText, selected && { color: colors.primaryDeep }]}>{label}</Text>
    </Pressable>
  );
}

function confirmDelete(title: string, onYes: () => void) {
  const message = `Ta bort "${title}"? Barnen ser det inte längre. Det som redan är gjort och intjänat finns kvar.`;
  if (Platform.OS === 'web') {
    if (globalThis.confirm?.(message)) onYes();
    return;
  }
  Alert.alert('Ta bort uppdrag', message, [
    { text: 'Avbryt', style: 'cancel' },
    { text: 'Ta bort', style: 'destructive', onPress: onYes },
  ]);
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', gap: space(2), paddingTop: space(2) },
  previewEmoji: {
    width: 88, height: 88, borderRadius: 44, backgroundColor: colors.surface, borderWidth: 3, borderColor: colors.line,
    alignItems: 'center', justifyContent: 'center',
  },
  label: { fontFamily: fonts.bodyBold, fontSize: 15, color: colors.ink },
  small: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  emoji: {
    width: 46, height: 46, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface,
  },
  chip: {
    paddingVertical: 9, paddingHorizontal: 14, borderRadius: radius.pill,
    borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface,
  },
  chipText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.ink },
  selected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
});
