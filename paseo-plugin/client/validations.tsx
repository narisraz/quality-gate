import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { YES, answerRpc, pendingRpc, taskCodeRpc, type Question, type TaskCode } from "../shared/live";
import { makeStyles, type Styles } from "./styles";
import { acceptsYes, ago, byRepo, essential, kindLabel, nbsp, repoName } from "./text";

const PENDING = ["quality-gate", "pending"];
const keyOf = (q: Question) => `${q.task}#${q.n}`;

/** The client's validations: every question quality-gate's agents wait on, and the code of the chosen task. */
export function ValidationsScreen({ theme, layout, params }: PluginScreenProps) {
  const s = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const pending = useRpc(pendingRpc);
  const { data, error, isLoading } = useQuery({ queryKey: PENDING, queryFn: () => pending({}), refetchInterval: 15_000 });
  const questions = data?.questions ?? [];
  const [picked, pick] = useState<string | null>(params.task && params.n ? `${params.task}#${params.n}` : null);
  const chosen = questions.find((q) => keyOf(q) === picked) ?? (layout.compact ? undefined : questions.find((q) => !acceptsYes(q)) ?? questions[0]);

  if (error) return <View style={[s.screen, s.listContent]}><Text style={s.error}>{error.message}</Text></View>;
  if (isLoading) return <View style={s.screen} />;
  if (!questions.length) return <View style={[s.screen, s.listContent]}><Text style={s.muted}>Aucune validation en attente.</Text></View>;

  if (layout.compact && chosen) return <Detail s={s} q={chosen} onBack={() => pick(null)} />;
  return (
    <View style={[s.screen, s.columns]}>
      <ScrollView style={s.list} contentContainerStyle={s.listContent}>
        {byRepo(questions).map((group) => (
          <View key={group.repo} style={{ gap: 12 }}>
            <Text style={s.group}>{group.repo}</Text>
            {group.questions.map((q) => (
              <Card key={keyOf(q)} s={s} q={q} selected={!layout.compact && chosen === q} compact={layout.compact} onOpen={() => pick(keyOf(q))} />
            ))}
          </View>
        ))}
      </ScrollView>
      {!layout.compact && chosen ? <Detail s={s} q={chosen} /> : null}
    </View>
  );
}

function useAnswer() {
  const answer = useRpc(answerRpc);
  const client = useQueryClient();
  return useMutation({ mutationFn: answer, onSuccess: () => client.invalidateQueries({ queryKey: PENDING }) });
}

function Card({ s, q, selected, compact, onOpen }: { s: Styles; q: Question; selected: boolean; compact: boolean; onOpen: () => void }) {
  const send = useAnswer();
  const [correcting, setCorrecting] = useState(false);
  const [text, setText] = useState("");
  const yes = acceptsYes(q);
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} style={[s.card, selected && s.cardSelected]}>
      <View style={s.row}>
        <Text style={s.title}>{q.request}</Text>
        <Text style={s.muted} numberOfLines={1}>{ago(q.at, Date.now())}</Text>
      </View>
      <View style={[s.chip, selected && s.chipOnSelected]}><Text style={s.chipText} numberOfLines={1}>{kindLabel(q)}</Text></View>
      <Text style={s.body}>{nbsp(essential(q))}</Text>
      {send.error ? <Text style={s.error}>{send.error.message}</Text> : null}
      {yes && !correcting ? (
        <View style={s.actions}>
          <Pressable accessibilityRole="button" style={[s.primary, s.grow]} disabled={send.isPending} onPress={() => send.mutate({ task: q.task, n: q.n, answer: YES })}>
            <Text style={s.primaryText}>Oui</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={[s.secondary, s.grow]} onPress={() => setCorrecting(true)}>
            <Text style={s.secondaryText}>Corriger</Text>
          </Pressable>
        </View>
      ) : null}
      {yes && correcting ? (
        <View style={s.answerRow}>
          <TextInput accessibilityLabel="Ta correction" style={s.input} value={text} onChangeText={setText} autoFocus />
          <Pressable accessibilityRole="button" style={s.primary} disabled={!text.trim() || send.isPending} onPress={() => send.mutate({ task: q.task, n: q.n, answer: text })}>
            <Text style={s.primaryText}>Envoyer</Text>
          </Pressable>
        </View>
      ) : null}
      {!yes && compact ? (
        <View style={[s.secondary, s.row, { alignItems: "center" }]}>
          <Text style={s.secondaryText}>Répondre et voir le code</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Detail({ s, q, onBack }: { s: Styles; q: Question; onBack?: () => void }) {
  const code = useRpc(taskCodeRpc);
  const { data } = useQuery({ queryKey: ["quality-gate", "code", q.task], queryFn: () => code({ task: q.task }), refetchInterval: 15_000 });
  const send = useAnswer();
  const [text, setText] = useState("");
  const yes = acceptsYes(q);
  return (
    <ScrollView style={s.detail} contentContainerStyle={s.detailContent}>
      <View style={{ gap: 8 }}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Retour aux validations" onPress={onBack}>
            <Text style={s.muted}>Retour à la liste</Text>
          </Pressable>
        ) : null}
        <Text style={s.muted} numberOfLines={1}>{[repoName(q), data?.branch ? `branche ${data.branch}` : null, data?.where ? `session ${data.where}` : null].filter(Boolean).join(", ")}</Text>
        <Text style={s.bigTitle}>{q.request}</Text>
      </View>
      <View style={{ gap: 12 }}>
        <Text style={s.question}>{nbsp(q.question)}</Text>
        {send.error ? <Text style={s.error}>{send.error.message}</Text> : null}
        <View style={s.answerRow}>
          {yes ? (
            <Pressable accessibilityRole="button" style={s.primary} disabled={send.isPending} onPress={() => send.mutate({ task: q.task, n: q.n, answer: YES })}>
              <Text style={s.primaryText}>Oui</Text>
            </Pressable>
          ) : null}
          <TextInput accessibilityLabel="Ta réponse" placeholder={yes ? "Ou ta correction" : "Ta réponse"} style={s.input} value={text} onChangeText={setText} />
          <Pressable accessibilityRole="button" style={yes ? s.secondary : s.primary} disabled={!text.trim() || send.isPending} onPress={() => send.mutate({ task: q.task, n: q.n, answer: text })}>
            <Text style={yes ? s.secondaryText : s.primaryText}>Envoyer</Text>
          </Pressable>
        </View>
      </View>
      {data && data.files.length ? <Code s={s} code={data} /> : null}
    </ScrollView>
  );
}

function Code({ s, code }: { s: Styles; code: TaskCode }) {
  const written = code.files.filter((f) => code.diffs[f.file]);
  const [file, setFile] = useState<string | null>(null);
  const shown = written.find((f) => f.file === file) ?? written[0];
  const lines = shown ? code.diffs[shown.file] : [];
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.title}>Code de la tâche</Text>
      <View style={s.fileChips}>
        {written.map((f) => (
          <Pressable key={f.file} accessibilityRole="button" onPress={() => setFile(f.file)} style={[s.fileChip, f === shown && s.fileChipActive]}>
            <Text style={s.mono} numberOfLines={1}>
              {f.file.split("/").pop()} {f.add ? <Text style={s.added}>+{f.add}</Text> : null} {f.del ? <Text style={s.removed}>−{f.del}</Text> : null}
            </Text>
          </Pressable>
        ))}
      </View>
      {shown ? (
        <View style={s.diffBox}>
          <View style={s.diffHead}><Text style={[s.mono, s.muted]} numberOfLines={1}>{shown.file}</Text></View>
          <ScrollView horizontal contentContainerStyle={{ paddingVertical: 8, flexDirection: "column" }}>
            {lines.map((l, i) => (
              <Text key={i} style={[s.mono, { paddingHorizontal: 16 }, l.t === " " && s.muted]}>
                <Text style={l.t === "+" ? s.added : l.t === "-" ? s.removed : undefined}>{l.t === "-" ? "−" : l.t}</Text> {l.text ?? ""}
              </Text>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}
