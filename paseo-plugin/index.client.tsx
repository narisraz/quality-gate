import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text } from "react-native";
import { ValidationsScreen } from "./client/validations";
import { pendingRpc } from "./shared/live";

function ValidationsItem({ currentScreen, openScreen, theme }: PluginSidebarItemProps) {
  const pending = useRpc(pendingRpc);
  const { data } = useQuery({ queryKey: ["quality-gate", "pending"], queryFn: () => pending({}), refetchInterval: 15_000 });
  const count = data?.questions.length ?? 0;
  return (
    <SidebarRow
      icon="ShieldCheck"
      label="Validations"
      active={currentScreen?.screenId === "validations"}
      trailing={count ? <Text style={{ color: theme.colors.foregroundMuted }}>{count}</Text> : undefined}
      onPress={() => openScreen({ screenId: "validations" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "validations", title: "Validations", Component: ValidationsScreen });
  client.addSidebarHeaderItem({ id: "validations", title: "Validations quality-gate", Component: ValidationsItem });
  return () => {};
}
