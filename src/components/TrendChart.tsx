import { useState } from 'react';
import { View, ScrollView } from 'react-native';
import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/hooks/use-theme';
import { levelColor } from '@/lib/pain-mood';
import type { MoodChartScheme } from '@/lib/app-settings';
import {
  clock,
  colors,
  dateLabel,
  keyOf,
  modes,
  scale,
  yTicks,
  type Trend,
  type Point,
  type Selection,
} from '@/lib/wellbeing';

export function TrendChart({
  chart,
  scheme,
  jump,
  selection,
}: {
  chart: Trend;
  scheme: MoodChartScheme;
  jump: (point: Point) => void;
  selection: Selection | null;
}) {
  const theme = useTheme();
  const [near, setNear] = useState<Point[]>([]);
  const [showChanges, setShowChanges] = useState(false);
  const points = chart.series.flatMap((s) => s.points);
  function choose(p: Point) {
    const close = points.filter((q) => Math.abs(q.x - p.x) < 12 && Math.abs(q.y - p.y) < 12);
    if (close.some((q) => q.key !== p.key || q.date !== p.date)) setNear(close);
    else {
      setNear([]);
      jump(p);
    }
  }
  function label(p: Point) {
    const entry = p.key ? chart.rows.find((r) => keyOf(r) === p.key) : null;
    return (
      modes[p.metric] +
      ' ' +
      Number(p.value.toFixed(1)) +
      '/10 · ' +
      (entry ? clock(entry.time) + ' · ' + entry.label : dateLabel(p.date))
    );
  }
  return (
    <View className="gap-2">
      {chart.series.map(({ metric }) => (
        <View key={metric} className="flex-row items-center gap-2">
          <Svg width={30} height={6}>
            <Line
              x1={0}
              x2={30}
              y1={3}
              y2={3}
              strokeWidth={3}
              stroke={colors[metric]}
              strokeDasharray={metric === 'mood' ? '6 4' : undefined}
            />
          </Svg>
          <Text className="text-xs font-medium">{scale(metric)}</Text>
        </View>
      ))}
      <Svg width="100%" height={200} viewBox="0 0 364 184">
        {yTicks.map((v) => (
          <Line key={v} x1={26} x2={338} y1={14 + (10 - v) * 16} y2={14 + (10 - v) * 16} stroke={theme.border} />
        ))}
        {yTicks.map((v) => (
          <SvgText key={v} x={4} y={18 + (10 - v) * 16} fontSize={11} fill={theme.textSecondary}>
            {v}
          </SvgText>
        ))}
        {chart.ticks.map((t) => (
          <SvgText key={t.x} x={t.x} y={178} textAnchor="middle" fontSize={11} fill={theme.textSecondary}>
            {t.label}
          </SvgText>
        ))}
        {!chart.single &&
          chart.changes.map((c, i) => (
            <Line key={i} x1={c.x} x2={c.x} y1={6} y2={158} stroke="#9666cb" strokeDasharray="2 3" />
          ))}
        {chart.series.map((s) =>
          s.points.length > 1 ? (
            <Polyline
              key={s.metric}
              points={s.line}
              fill="none"
              stroke={colors[s.metric]}
              strokeWidth={2}
              strokeDasharray={s.metric === 'mood' ? '6 4' : undefined}
            />
          ) : null,
        )}
        {points.map((p, i) => (
          <Circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={selection?.key && selection.key === p.key ? 7 : 5}
            fill={chart.mode === 'compare' ? colors[p.metric] : levelColor(p.metric, p.value, scheme)}
            stroke={theme.background}
            strokeWidth={1.4}
          />
        ))}
        {points.map((p, i) => (
          <Circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={13}
            fill="transparent"
            accessible
            accessibilityLabel={label(p)}
            onPress={() => choose(p)}
          />
        ))}
      </Svg>
      {near.length > 0 && (
        <ScrollView nestedScrollEnabled style={{ maxHeight: 150 }}>
          <Text muted>Choose a reading</Text>
          {near.map((p, i) => (
            <Button
              key={i}
              variant="secondary"
              label={label(p)}
              onPress={() => {
                setNear([]);
                jump(p);
              }}
            />
          ))}
        </ScrollView>
      )}
      <Text muted className="text-xs">
        {chart.explanation}.{' '}
        {chart.single ? 'Tap a reading to see its log.' : 'Tap a day to see its readings and logs.'}
      </Text>
      {chart.changes.length > 0 && (
        <Button
          variant="secondary"
          size="compact"
          label={(showChanges ? 'Hide' : 'Show') + ' medication changes (' + chart.changes.length + ')'}
          onPress={() => setShowChanges(!showChanges)}
        />
      )}
      {showChanges &&
        chart.changes.map((c, i) => (
          <Text key={i} className="text-sm">
            {dateLabel(c.date)} · {c.label}
          </Text>
        ))}
    </View>
  );
}
