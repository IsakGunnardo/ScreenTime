import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ErrorState, Screen } from '@/components/Screen';
import { Body, Button, H1 } from '@/components/ui';
import { api } from '@/lib/api';
import type { ChildSummary, ChoreSuggestion, ChoreTemplate } from '@/lib/types';
import { chunky, colors, fonts, radius, space } from '@/theme';

export default function ChoresScreen() {
  const chores = useQuery({ queryKey: ['choreTemplates'], queryFn: api.choreTemplates });
  const suggestions = useQuery({ queryKey: ['choreSuggestions'], queryFn: api.choreSuggestions, staleTime: Infinity });
  const kids = useQuery({ queryKey: ['kids'], queryFn: api.children });

  // Förslag som familjen redan har (samma namn) visas som tillagda.
  const have = new Set((chores.data ?? []).map((c) => c.title.toLowerCase()));
  const byCategory = new Map<string, { s: ChoreSuggestion; index: number }[]>();
  suggestions.data?.forEach((s, index) => {
    const list = byCategory.get(s.category) ?? [];
    list.push({ s, index });
    byCategory.set(s.category, list);
  });

  return (
    <Screen back refreshing={chores.isRefetching} onRefresh={chores.refetch}>
      <View style={{ gap: space(1) }}>
        <H1>Uppdrag</H1>
        <Body>Det här kan barnen göra varje dag. Lägg till egna eller välj bland förslagen.</Body>
      </View>

      <Button label="Skapa eget uppdrag" icon="✍️" onPress={() => router.push('/parent/chore-form')} />

      <Text style={styles.section}>Familjens uppdrag {chores.data ? `(${chores.data.length})` : ''}</Text>
      {chores.isPending ? <ActivityIndicator color={colors.primary} /> : null}
      {chores.isError ? <ErrorState message={chores.error.message} onRetry={() => chores.refetch()} /> : null}
      {chores.data?.length === 0 ? <Body>Inga uppdrag än. Välj några förslag nedan!</Body> : null}
      {chores.data?.map((c) => <TemplateRow key={c.id} chore={c} kids={kids.data ?? []} />)}

      <View style={{ gap: space(1), marginTop: space(4) }}>
        <Text style={styles.section}>Förslag</Text>
        <Body>Tryck för att anpassa och lägga till.</Body>
      </View>
      {[...byCategory.entries()].map(([category, items]) => (
        <View key={category} style={{ gap: space(2) }}>
          <Text style={styles.category}>{category}</Text>
          <View style={styles.wrap}>
            {items.map(({ s, index }) => {
              const added = have.has(s.title.toLowerCase());
              return (
                <Pressable
                  key={index}
                  disabled={added}
                  onPress={() => router.push({ pathname: '/parent/chore-form', params: { suggestion: String(index) } })}
                  accessibilityRole="button"
                  accessibilityLabel={added ? `${s.title}, redan tillagt` : `Lägg till ${s.title}`}
                  style={({ pressed }) => [styles.suggestion, added && styles.suggestionAdded, pressed && { opacity: 0.7 }]}
                >
                  <Text style={{ fontSize: 18 }}>{s.emoji}</Text>
                  <Text style={[styles.suggestionText, added && { color: colors.inkSoft }]}>{s.title}</Text>
                  <Text style={styles.suggestionMeta}>{added ? '✓' : `${s.minutes} min`}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Screen>
  );
}

function TemplateRow({ chore, kids }: { chore: ChoreTemplate; kids: ChildSummary[] }) {
  const assigned = chore.childIds.length === 0
    ? 'Alla barn'
    : kids.filter((k) => chore.childIds.includes(k.id)).map((k) => `${k.avatar} ${k.name}`).join('  ');
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/parent/chore-form', params: { id: chore.id } })}
      accessibilityRole="button"
      accessibilityLabel={`Ändra ${chore.title}`}
      style={({ pressed }) => [styles.row, pressed && { transform: [{ translateY: 3 }], borderBottomWidth: 2 }]}
    >
      <View style={styles.emojiBox}>
        <Text style={{ fontSize: 28 }}>{chore.emoji}</Text>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.title}>{chore.title}</Text>
        <Text style={styles.meta}>
          ⏱️ {chore.minutes} min{chore.requiresPhoto ? ' · 📸 foto' : ''}{chore.aiCheck ? ' · 🤖 AI' : ''}
        </Text>
        <Text style={styles.meta}>{assigned || 'Inga barn'}</Text>
      </View>
      <Text style={styles.chev}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { fontFamily: fonts.displayBold, fontSize: 21, color: colors.ink, marginTop: space(2) },
  category: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.inkSoft, textTransform: 'uppercase', letterSpacing: 0.6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  suggestion: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 12,
    borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line,
  },
  suggestionAdded: { backgroundColor: colors.surfaceMuted, borderColor: colors.surfaceMuted },
  suggestionText: { fontFamily: fonts.bodyBold, fontSize: 14, color: colors.ink },
  suggestionMeta: { fontFamily: fonts.body, fontSize: 12, color: colors.inkSoft },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.surface,
    borderRadius: radius.md, padding: space(3), borderWidth: 2, borderColor: colors.line, ...chunky(colors.line, 5),
  },
  emojiBox: {
    width: 54, height: 54, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { fontFamily: fonts.bodyBold, fontSize: 17, color: colors.ink },
  meta: { fontFamily: fonts.body, fontSize: 13, color: colors.inkSoft },
  chev: { fontFamily: fonts.displayBold, fontSize: 28, color: colors.primary },
});
