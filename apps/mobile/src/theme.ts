/** Shared UI roles. Keep the system font for native CJK fallback and text scaling. */
export const colors = {
  felt: '#1f6b47',
  pine: '#123e32',
  selected: '#185440',
  paper: '#fdfaf2',
  secondary: '#f6f3e8',
  soft: '#e5ede6',
  line: '#d3ded5',
  ink: '#193e33',
  body: '#304b40',
  muted: '#506459',
  light: '#fffaf0',
  subtle: '#d4eadc',
  gold: '#ffda64',
  highlight: '#ffe18a',
  danger: '#b5322b',
  dangerEdge: '#81241f',
  disabled: '#dce2dc',
  disabledInk: '#536259',
  scrim: 'rgba(5,23,18,0.68)',
} as const;

export const typography = {
  title: { fontSize: 20, lineHeight: 26, fontWeight: '800' },
  section: { fontSize: 16, lineHeight: 22, fontWeight: '800' },
  button: { fontSize: 15, lineHeight: 20, fontWeight: '800', textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  hint: { fontSize: 13, lineHeight: 18 },
} as const;

export const size = { icon: 18, toolIcon: 20, tool: 40, control: 44, radius: 12, panelRadius: 18 } as const;
export const space = { small: 6, row: 8, group: 12, panel: 16 } as const;
export const switchColors = { trackColor: { true: colors.selected, false: '#75867e' }, thumbColor: '#fff' };
export const pressed = { opacity: 0.78 };

/** Reduce outer space before shrinking text or touch targets. */
export function screenInsets(width: number, height: number) {
  return {
    paddingHorizontal: width < 360 ? space.row : width >= 800 ? space.panel : space.group,
    paddingVertical: height < 430 ? space.small : space.group,
    gap: height < 430 ? space.small : space.row,
  };
}
