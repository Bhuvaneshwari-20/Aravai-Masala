import React, { useEffect, useState } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import api, { errMsg } from '../api';
import { useUi } from '../ui';
import { COLORS } from '../theme';

const GOLD = '#B45309';
const GOLD_SOFT = '#FEF3C7';

export const approverText = (n) =>
  n === 0 ? 'Only Super Admin' : `${n} approver${n > 1 ? 's' : ''} + Super Admin`;

export default function ApprovalsTab() {
  const { toast } = useUi();
  const [steps, setSteps] = useState([]);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const r = (await api.get('/accounts/approvals')).data.data;
        setSteps(r.steps);
        setPeople(r.users);
      } catch (e) { toast(errMsg(e)); }
      setLoading(false);
    })();
  }, []); // eslint-disable-line

  const toggle = async (step, userId) => {
    const prev = steps;
    const next = step.approver_ids.includes(userId)
      ? step.approver_ids.filter((x) => x !== userId)
      : [...step.approver_ids, userId];

    setSteps(prev.map((s) => (s.step_key === step.step_key ? { ...s, approver_ids: next } : s)));
    setSaving(step.step_key);
    try {
      await api.put(`/accounts/approvals/${step.step_key}`, { user_ids: next });
      toast('Approvers saved');
    } catch (e) {
      setSteps(prev);            // roll back on failure
      toast(errMsg(e));
    }
    setSaving(null);
  };

  if (loading) return null;

  return (
    <View style={s.wrap}>
      {steps.map((step) => {
        const n = step.approver_ids.length;
        return (
          <View key={step.step_key} style={s.card}>
            <View style={s.head}>
              <View style={s.icon}><MCI name="check-decagram-outline" size={20} color={GOLD} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.title}>{step.title}</Text>
                <Text style={s.desc}>{step.description}</Text>
              </View>
              <Text style={[s.summary, n === 0 && { color: COLORS.grey }]}>{approverText(n)}</Text>
            </View>

            <View style={s.pills}>
              {people.map((p) => {
                const on = step.approver_ids.includes(p.id);
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => toggle(step, p.id)}
                    disabled={saving === step.step_key}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    style={({ hovered }) => [s.pill, on && s.pillOn, !on && hovered && { backgroundColor: COLORS.bg }]}
                  >
                    <MCI name={on ? 'check-circle' : 'circle-outline'} size={16} color={on ? '#fff' : COLORS.grey} />
                    <Text style={[s.pillName, on && { color: '#fff' }]}>{p.full_name}</Text>
                    <Text style={[s.pillRole, on && { color: '#FDE68A' }]}>{p.role_name}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 12 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 16, marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'flex-start' },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: GOLD_SOFT, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  title: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  desc: { fontSize: 12.5, color: COLORS.grey, marginTop: 2 },
  summary: { fontSize: 12.5, fontWeight: '800', color: GOLD, marginLeft: 8 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  pill: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, borderWidth: 1.5, borderColor: COLORS.border, backgroundColor: '#fff', paddingHorizontal: 10, paddingVertical: 6, marginRight: 8, marginBottom: 8 },
  pillOn: { backgroundColor: GOLD, borderColor: GOLD },
  pillName: { marginLeft: 6, fontSize: 13, fontWeight: '700', color: COLORS.text },
  pillRole: { marginLeft: 6, fontSize: 11, color: COLORS.grey },
});