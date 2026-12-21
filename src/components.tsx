import React, { useRef, useState } from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Account, Transaction, dateLabel, money } from "./domain";
import { C, s } from "./styles";
type IconName = React.ComponentProps<typeof Ionicons>["name"];
export const categoryIcons: Record<string, IconName> = {
  FOOD: "restaurant-outline",
  GROCERIES: "basket-outline",
  TRAVEL: "train-outline",
  SALARY: "briefcase-outline",
  SHOPPING: "bag-handle-outline",
  BILLS: "receipt-outline",
  REFUND: "return-down-back-outline",
  HEALTH: "medkit-outline",
};
export const readable = (value: string) =>
  value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
export function Icon({
  name,
  color = C.ink,
  size = 22,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  return <Ionicons name={name} size={size} color={color} accessible={false} />;
}
export function Button({
  label,
  icon,
  onPress,
  disabled = false,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.iconButton,
        pressed && s.pressed,
        disabled && { opacity: 0.4 },
      ]}
    >
      <Icon name={icon} />
    </Pressable>
  );
}
export function Detail({
  transaction: t,
  account,
  onClose,
}: {
  transaction?: Transaction;
  account?: Account;
  onClose: () => void;
}) {
  const heading = useRef<Text>(null);
  return (
    <Modal
      visible={!!t}
      animationType="slide"
      onRequestClose={onClose}
      onShow={() => {
        const node = findNodeHandle(heading.current);
        if (node) AccessibilityInfo.setAccessibilityFocus(node);
      }}
    >
      <SafeAreaView style={s.safe}>
        <View style={s.header}>
          <Text ref={heading} accessibilityRole="header" style={s.title}>
            Transaction
          </Text>
          <Button
            label="Close transaction details"
            icon="close"
            onPress={onClose}
          />
        </View>
        {t && (
          <ScrollView contentContainerStyle={s.detailBody}>
            <View style={s.detailIcon}>
              <Icon
                name={
                  t.ownTransfer
                    ? "swap-horizontal"
                    : (categoryIcons[t.category] ?? "card-outline")
                }
                size={32}
              />
            </View>
            <Text style={s.detailMerchant}>{t.merchant}</Text>
            <Text style={s.detailAmount}>
              {t.direction === "credit" ? "+" : "−"}
              {money(t.amountMinor, t.currency)}
            </Text>
            <Text style={s.detailCaption}>
              {readable(t.status)} · {dateLabel(t.occurredAt, true)} IST
            </Text>
            <View style={s.note}>
              <Icon name="information-circle-outline" />
              <Text style={s.noteText}>
                {t.ownTransfer
                  ? "Between your own accounts. Visible in history, but neither spending nor income."
                  : t.status !== "POSTED"
                    ? "Not posted yet. Visible in history, excluded from monthly totals."
                    : t.inrMinor === null
                      ? "No INR settlement supplied. Excluded from INR totals, which are marked incomplete."
                      : t.direction === "credit"
                        ? "Included in money received for this Indian calendar month."
                        : "Included in spending for this Indian calendar month."}
              </Text>
            </View>
            <View style={s.card}>
              {[
                ["Category", readable(t.category)],
                [
                  "Account",
                  `${account?.nickname ?? account?.bank ?? t.accountId}${account ? " · " + account.last4 : ""}`,
                ],
                ["Account ID", t.accountId],
                ["Direction", readable(t.direction)],
                ["Currency", t.currency],
                ...(t.currency !== "INR"
                  ? [
                      [
                        "INR settlement",
                        t.inrMinor === null
                          ? "Not supplied"
                          : money(t.inrMinor),
                      ],
                    ]
                  : []),
                ["Transaction ID", t.id],
                [
                  "Last updated",
                  `${dateLabel(t.updatedAt, true)} IST${!t.raw.updated_at ? " (transaction time; source has no update time)" : ""}`,
                ],
              ].map(([label, value]) => (
                <View key={label} style={s.detailField}>
                  <Text style={s.fieldLabel}>{label}</Text>
                  <Text selectable style={s.fieldValue}>
                    {value}
                  </Text>
                </View>
              ))}
            </View>
            <Text style={s.sectionTitle}>All source data</Text>
            <Text style={s.caption}>
              Unmodified fields from the latest version, including any extra
              information supplied by the bank.
            </Text>
            <Text selectable style={s.raw}>
              {JSON.stringify(t.raw, null, 2)}
            </Text>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}
export function Settings({
  visible,
  origin,
  syncing,
  onClose,
  onSave,
}: {
  visible: boolean;
  origin: string;
  syncing: boolean;
  onClose: () => void;
  onSave: (value: string) => Promise<void>;
}) {
  const [value, setValue] = useState(origin),
    [error, setError] = useState("");
  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      onShow={() => {
        setValue(origin);
        setError("");
      }}
    >
      <SafeAreaView style={s.safe}>
        <View style={s.header}>
          <Text accessibilityRole="header" style={s.title}>
            Connection
          </Text>
          <Button
            label="Close connection settings"
            icon="close"
            onPress={onClose}
          />
        </View>
        <ScrollView
          contentContainerStyle={s.detailBody}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={s.sectionTitle}>Your mock server</Text>
          <Text style={s.caption}>
            On a real phone, use your computer’s LAN IP on the same Wi-Fi.
            Android emulator: http://10.0.2.2:4010
          </Text>
          <Text style={s.inputLabel}>Server URL</Text>
          <TextInput
            accessibilityLabel="Server URL"
            value={value}
            onChangeText={setValue}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={s.urlInput}
          />
          <Text style={s.caption}>
            Each server has its own offline cache. Switching never clears
            another server’s history.
          </Text>
          {!!error && (
            <Text accessibilityRole="alert" style={s.errorText}>
              {error}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: syncing }}
            disabled={syncing}
            style={[s.primary, syncing && { opacity: 0.4 }]}
            onPress={() => {
              void onSave(value)
                .then(onClose)
                .catch((e) => setError(e.message));
            }}
          >
            <Text style={s.primaryText}>
              {syncing ? "Sync in progress…" : "Save & connect"}
            </Text>
          </Pressable>
          <View style={s.note}>
            <Icon name="shield-checkmark-outline" />
            <Text style={s.noteText}>
              This assignment uses a local mock server. No bank login or real
              account connection is needed.
            </Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
