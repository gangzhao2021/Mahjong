/** Lesson menu and the guided lesson view (PRD §27). */
import { colors, typography, screenInsets, pressed as pressFeedback } from '../theme';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import { useViewport } from '../components/useViewport';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { Felt } from '../components/Felt';
import { GameScreen } from '../screens/GameScreen';
import { T, tr } from '../strings';
import { LESSONS, type Lesson } from './lessons';
import { completedLessons } from './progress';
import { useTutorial } from './useTutorial';

const PROGRESS_KEY = 'mahjong.tutorialDone';

export async function loadTutorialProgress(): Promise<string[]> {
  try {
    await saving;
    return completedLessons(JSON.parse((await AsyncStorage.getItem(PROGRESS_KEY)) ?? '[]'));
  } catch {
    return [];
  }
}

// The lobby can request progress immediately after a lesson ends.
let saving = Promise.resolve();

export function TutorialScreen({ onExit }: { onExit(): void }) {
  const [done, setDone] = useState<string[] | null>(null);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  // One card per row on a phone held upright, two on a small landscape screen, three when there's room.
  const { width, height, large, short } = useViewport();
  const cardBasis = large || width < 520 ? '100%' : width < 800 ? '45%' : '30%';

  useEffect(() => {
    void loadTutorialProgress().then(setDone);
  }, []);

  const complete = useCallback((id: string) => {
    if (!done || done.includes(id)) return;
    const updated = [...done, id];
    setDone(updated);
    saving = saving.then(() => AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(updated))).catch(() => {
      // Keep this session's progress even if device storage is unavailable.
    });
  }, [done]);

  if (!done) return <Felt style={styles.loading}><Text style={styles.subtitle}>{T.loading}</Text></Felt>;
  if (lesson) {
    const index = LESSONS.indexOf(lesson);
    return (
      <LessonView
        key={lesson.id}
        lesson={lesson}
        onExit={() => setLesson(null)}
        onComplete={complete}
        onFinish={() => setLesson(LESSONS[index + 1] ?? null)}
      />
    );
  }

  const next = LESSONS.find((l) => !done.includes(l.id));
  const header = (
    <>
      <View style={[styles.menuHead, large && { flexWrap: 'wrap' }]}>
        <View style={[styles.menuTitles, large && { flex: 0, flexBasis: '100%' }]}>
          <Text accessibilityRole="header" style={styles.title}>{T.tutorial.title}</Text>
          <Text style={styles.subtitle}>{next ? T.tutorial.subtitle : T.tutorial.allDone}</Text>
        </View>
        <Text style={styles.progress}>
          {done.length}/{LESSONS.length}
        </Text>
        <Btn label={T.tutorial.back} onPress={onExit} />
      </View>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={T.tutorial.title}
        accessibilityValue={{ min: 0, max: LESSONS.length, now: done.length }}>
        {LESSONS.map(l => <View key={l.id} style={[styles.segment, done.includes(l.id) && styles.filled]} />)}
      </View>
    </>
  );
  return (
    <Felt style={screenInsets(width, height)}>
      {!large && !short && header}
      <ScrollView contentContainerStyle={styles.cards}>
        {(large || short) && header}
        {LESSONS.map((l, i) => {
          const finished = done.includes(l.id);
          const isNext = l === next;
          const [, number, name] = tr(l.title).match(/^(\d+)\.\s*(.*)$/) ?? [null, String(i + 1), tr(l.title)];
          return (
            <Pressable
              key={l.id}
              style={({ pressed }) => [styles.card, { flexBasis: cardBasis }, large && styles.largeCard, isNext && styles.cardNext, pressed && styles.pressed]}
              onPress={() => setLesson(l)}
              accessibilityRole="button"
              accessibilityLabel={tr(l.title)}
              accessibilityHint={finished ? T.tutorial.review : tr(l.summary)}
            >
              <View style={[styles.number, finished && styles.numberDone, isNext && styles.numberNext]}>
                {finished ? <Check color="#fff" size={20} /> : <Text style={styles.numberText}>{number}</Text>}
              </View>
              <View style={[styles.cardBody, large && { flex: 0, flexBasis: 'auto', width: '100%' }]}>
                <Text style={styles.cardTitle}>{name}</Text>
                <Text style={styles.cardText}>{tr(l.summary)}</Text>
              </View>
              {isNext ? <Text style={[styles.cardNextLabel, large && { maxWidth: '100%' }]}>{done.length ? T.continueLesson : T.startLesson}</Text>
                : finished ? <Text style={styles.review}>{T.tutorial.review}</Text> : <ChevronRight color="#577366" size={18} />}
            </Pressable>
          );
        })}
      </ScrollView>
    </Felt>
  );
}

function LessonView({ lesson, onExit, onComplete, onFinish }: { lesson: Lesson; onComplete(id: string): void; onExit(): void; onFinish(): void }) {
  const t = useTutorial(lesson, onExit);
  const step = lesson.steps[t.stepIndex];
  useEffect(() => {
    if (t.done) onComplete(lesson.id);
  }, [t.done, lesson.id, onComplete]);
  const { height } = useWindowDimensions();
  const compact = height < 420;
  const coach = (
    <View style={styles.coach}>
      <Btn icon={ChevronLeft} iconOnly label={T.tutorial.back} onPress={onExit} />
      <View style={[styles.coachCard, compact && styles.compactCoach]}>
        <ScrollView style={styles.instructions} key={t.busy ? 'watch' : t.stepIndex + (t.hint ? '-hint' : '')} contentContainerStyle={styles.copy}>
          {t.hint && <Text accessibilityRole="alert" style={styles.coachHint}>{t.hint}</Text>}
          <Text accessibilityLiveRegion="polite" style={styles.coachStep}>
            {tr(lesson.title)} · {Math.min(t.stepIndex + 1, lesson.steps.length)}/{lesson.steps.length}
          </Text>
          <Text accessibilityLiveRegion="polite" style={[styles.coachText, compact && styles.smallText, t.done && styles.success]}>
            {t.done ? T.tutorial.lessonDone : t.busy ? T.tutorial.watching : tr(step.text)}
          </Text>
          {/* Keep scripted dialogue with the instructions instead of covering seats with bubbles. */}
          {!t.done && !t.busy &&
            step.say?.map((line, i) => (
              <Text key={i} style={styles.coachSay}>
                {t.game.table.seats[line.seat].avatar} {t.game.table.seats[line.seat].name}{T.colon}“{tr(line.text)}”
              </Text>
            ))}
        </ScrollView>
        {t.done ? (
          <Btn label={lesson === LESSONS[LESSONS.length - 1] ? T.tutorial.lessons : T.tutorial.continue} primary onPress={onFinish} />
        ) : !step.expect ? (
          <Btn label={T.tutorial.next} primary disabled={t.busy} onPress={t.next} />
        ) : null}
      </View>
    </View>
  );
  return <GameScreen game={t.game} onNewGame={() => undefined} lesson={{ coach, interactive: !!step?.expect && !t.busy }} />;
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', justifyContent: 'center' },
  track: { flexDirection: 'row', gap: 5, width: '100%', maxWidth: 980, alignSelf: 'center' },
  segment: { height: 5, flex: 1, borderRadius: 4, backgroundColor: '#ffffff40' },
  filled: { backgroundColor: '#ffda68' },
  menuHead: { width: '100%', maxWidth: 980, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12 },
  menuTitles: { flex: 1, gap: 2 },
  title: { ...typography.title, color: colors.light },
  subtitle: { color: colors.subtle, fontSize: 13 },
  progress: { color: colors.gold, fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  // Cards keep their own height and sit in the middle: stretched to fill a big screen they were mostly empty.
  cards: { flexGrow: 1, paddingVertical: 4, flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignContent: 'center', width: '100%', maxWidth: 980, alignSelf: 'center' },
  card: {
    flexGrow: 1,
    flexBasis: '30%',
    minHeight: 80,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 10,
    borderRadius: 14,
    backgroundColor: colors.paper,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  largeCard: { flexDirection: 'column', alignItems: 'flex-start' },
  cardNext: { backgroundColor: '#ffedb1', borderWidth: 2, borderColor: '#ffcf4c' },
  pressed: pressFeedback,
  number: { minWidth: 40, minHeight: 40, borderRadius: 20, backgroundColor: '#e8e0cc', alignItems: 'center', justifyContent: 'center' },
  numberDone: { backgroundColor: '#20684b' },
  numberNext: { backgroundColor: colors.gold },
  numberText: { fontSize: 18, fontWeight: '900', color: colors.muted },
  review: { fontWeight: '700', color: '#20684b', fontSize: 13 },
  cardBody: { flex: 1, gap: 2 },
  cardTitle: { fontWeight: '900', color: colors.ink, fontSize: 16 },
  cardText: { color: '#4d5d56', fontSize: 13, lineHeight: 18 },
  cardNextLabel: { maxWidth: '32%', textAlign: 'center', padding: 8, borderRadius: 10, backgroundColor: '#184938', color: '#fff8dc', fontSize: 12, fontWeight: '800' },
  coach: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, maxHeight: '28%', marginBottom: 4 },
  coachCard: {
    flex: 1, flexDirection: 'row', alignItems: 'center', maxHeight: '100%',
    backgroundColor: colors.light, borderRadius: 14, padding: 8, gap: 6, borderLeftWidth: 4, borderColor: colors.gold,
  },
  compactCoach: { paddingVertical: 4 },
  instructions: { alignSelf: 'stretch', maxHeight: '100%', minWidth: 0 },
  smallText: { fontSize: 13, lineHeight: 17 },
  copy: { gap: 4 },
  coachStep: { color: '#216149', fontSize: 12, fontWeight: '800' },
  success: { color: '#185940', fontWeight: '800' },
  coachText: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  coachHint: { color: '#952e19', backgroundColor: '#ffe5ce', borderRadius: 6, padding: 5, fontWeight: '700', fontSize: 13 },
  coachSay: { color: colors.muted, fontSize: 13, fontStyle: 'italic' },
});
