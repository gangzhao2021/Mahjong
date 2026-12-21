/** Lesson menu and the guided lesson view (PRD §27). */
import { ChevronLeft } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Btn } from '../components/ActionBar';
import { Felt } from '../components/Felt';
import { GameScreen } from '../screens/GameScreen';
import { T, tr } from '../strings';
import { LESSONS, type Lesson } from './lessons';
import { useTutorial } from './useTutorial';

const PROGRESS_KEY = 'mahjong.tutorialDone';

export async function loadTutorialProgress(): Promise<string[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(PROGRESS_KEY)) ?? '[]') as string[];
  } catch {
    return [];
  }
}

async function markDone(id: string): Promise<string[]> {
  const done = [...new Set([...(await loadTutorialProgress()), id])];
  try {
    await AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(done));
  } catch {
    // Progress just isn't remembered.
  }
  return done;
}

export function TutorialScreen({ onExit }: { onExit(): void }) {
  const [done, setDone] = useState<string[]>([]);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  // One card per row on a phone held upright, two on a small landscape screen, three when there's room.
  const { width } = useWindowDimensions();
  const cardBasis = width < 520 ? '100%' : width < 800 ? '45%' : '30%';

  useEffect(() => {
    void loadTutorialProgress().then(setDone);
  }, []);

  if (lesson) {
    const index = LESSONS.indexOf(lesson);
    return (
      <LessonView
        key={lesson.id}
        lesson={lesson}
        onExit={() => setLesson(null)}
        onFinish={async () => {
          setDone(await markDone(lesson.id));
          setLesson(LESSONS[index + 1] ?? null);
        }}
      />
    );
  }

  const next = LESSONS.find((l) => !done.includes(l.id));
  return (
    <Felt style={styles.menu}>
      <View style={styles.menuHead}>
        <View style={styles.menuTitles}>
          <Text style={styles.title}>{T.tutorial.title}</Text>
          <Text style={styles.subtitle}>{T.tutorial.subtitle}</Text>
        </View>
        <Text style={styles.progress}>
          {done.length}/{LESSONS.length}
        </Text>
        <Btn label={T.tutorial.back} onPress={onExit} />
      </View>
      <ScrollView contentContainerStyle={styles.cards}>
        {LESSONS.map((l, i) => {
          const finished = done.includes(l.id);
          const isNext = l === next;
          const [, number, name] = tr(l.title).match(/^(\d+)\.\s*(.*)$/) ?? [null, String(i + 1), tr(l.title)];
          return (
            <Pressable
              key={l.id}
              style={({ pressed }) => [styles.card, { flexBasis: cardBasis }, isNext && styles.cardNext, pressed && styles.pressed]}
              onPress={() => setLesson(l)}
              accessibilityRole="button"
              accessibilityLabel={tr(l.title)}
            >
              <View style={[styles.number, finished && styles.numberDone, isNext && styles.numberNext]}>
                <Text style={[styles.numberText, finished && styles.numberTextOn]}>{finished ? '✓' : number}</Text>
              </View>
              <View style={styles.cardBody}>
                <Text style={styles.cardTitle}>{name}</Text>
                <Text style={styles.cardText}>{tr(l.summary)}</Text>
                {isNext && <Text style={styles.cardNextLabel}>{done.length ? T.continueLesson : T.startLesson}</Text>}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </Felt>
  );
}

function LessonView({ lesson, onExit, onFinish }: { lesson: Lesson; onExit(): void; onFinish(): void }) {
  const t = useTutorial(lesson, onExit);
  const step = lesson.steps[t.stepIndex];
  const coach = (
    <View style={styles.coach}>
      <Pressable onPress={onExit} accessibilityRole="button" accessibilityLabel={T.tutorial.back} style={styles.back}>
        <ChevronLeft size={24} color="#fff6d9" />
      </Pressable>
      <View style={styles.coachCard}>
        <ScrollView key={t.stepIndex + (t.hint ? '-hint' : '')} contentContainerStyle={styles.copy}>
          {t.hint && <Text accessibilityRole="alert" style={styles.coachHint}>{t.hint}</Text>}
          <Text style={styles.coachStep}>
            {tr(lesson.title)} · {Math.min(t.stepIndex + 1, lesson.steps.length)}/{lesson.steps.length}
          </Text>
          {t.done ? <Text style={styles.coachText}>{T.tutorial.lessonDone}</Text> : <Text style={styles.coachText}>{tr(step.text)}</Text>}
          {/* Keep scripted dialogue with the instructions instead of covering seats with bubbles. */}
          {!t.done &&
            step.say?.map((line, i) => (
              <Text key={i} style={styles.coachSay}>
                {t.game.table.seats[line.seat].avatar} {t.game.table.seats[line.seat].name}{T.colon}“{tr(line.text)}”
              </Text>
            ))}
        </ScrollView>
        {t.done ? (
          <Btn label={T.tutorial.continue} primary onPress={onFinish} />
        ) : !step.expect ? (
          <Btn label={T.tutorial.next} primary disabled={t.busy} onPress={t.next} />
        ) : null}
      </View>
    </View>
  );
  return <GameScreen game={t.game} onNewGame={() => undefined} lesson={{ coach, interactive: !!step?.expect && !t.busy }} />;
}

const styles = StyleSheet.create({
  menu: { padding: 16, gap: 12 },
  menuHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  menuTitles: { flex: 1, gap: 2 },
  title: { color: '#fff8e1', fontSize: 22, fontWeight: '900' },
  subtitle: { color: '#c8e6c9', fontSize: 13 },
  progress: { color: '#ffd54f', fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  // Cards keep their own height and sit in the middle: stretched to fill a big screen they were mostly empty.
  cards: { flexGrow: 1, paddingVertical: 4, flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignContent: 'center', width: '100%', maxWidth: 980, alignSelf: 'center' },
  card: {
    flexGrow: 1,
    flexBasis: '30%',
    minHeight: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#fdfaf2',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  cardNext: { borderWidth: 3, borderColor: '#ffca28' },
  pressed: { transform: [{ scale: 0.97 }] },
  number: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#e8e0cc', alignItems: 'center', justifyContent: 'center' },
  numberDone: { backgroundColor: '#43a047' },
  numberNext: { backgroundColor: '#ffca28' },
  numberText: { fontSize: 18, fontWeight: '900', color: '#6d4c41' },
  numberTextOn: { color: '#fff' },
  cardBody: { flex: 1, gap: 2 },
  cardTitle: { fontWeight: '900', color: '#3e2723', fontSize: 15 },
  cardText: { color: '#5d4037', fontSize: 12 },
  cardNextLabel: { color: '#805600', fontSize: 12, fontWeight: '800' },
  coach: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, maxHeight: '28%', marginBottom: 4 },
  back: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#123f31' },
  coachCard: {
    flex: 1, flexDirection: 'row', alignItems: 'center', maxHeight: '100%',
    backgroundColor: '#fffaf0', borderRadius: 14, padding: 8, gap: 6, borderLeftWidth: 4, borderColor: '#ffd54f',
  },
  copy: { gap: 4 },
  coachStep: { color: '#786042', fontSize: 12, fontWeight: '700' },
  coachText: { color: '#3e2723', fontSize: 14, lineHeight: 20 },
  coachHint: { color: '#c62828', fontSize: 13 },
  coachSay: { color: '#6d4c41', fontSize: 13, fontStyle: 'italic' },
});
