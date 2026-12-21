import React, { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StatusBar,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  Account,
  Transaction,
  dateLabel,
  money,
  monthLabel,
} from "./src/domain";
import { detailFor, indexHistory, sectionsFor } from "./src/selectors";
import { useTrack } from "./src/useTrack";
import {
  Button,
  Detail,
  Icon,
  Settings,
  categoryIcons,
  readable,
} from "./src/components";
import { C, s } from "./src/styles";

const TransactionRow = memo(function TransactionRow({
  item,
  account,
  onOpen,
}: {
  item: Transaction;
  account?: Account;
  onOpen: (id: string) => void;
}) {
  const credit = item.direction === "credit",
    amount = money(item.amountMinor, item.currency);
  const status = item.ownTransfer ? "Own transfer" : readable(item.status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.merchant}, ${credit ? "received" : "paid"} ${amount}, ${dateLabel(item.occurredAt)}, ${status}. Open transaction details.`}
      onPress={() => onOpen(item.id)}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
    >
      <View
        style={[
          s.categoryIcon,
          (credit || item.ownTransfer) && { backgroundColor: C.mint },
        ]}
      >
        <Icon
          name={
            item.ownTransfer
              ? "swap-horizontal-outline"
              : (categoryIcons[item.category] ?? "card-outline")
          }
          size={21}
        />
      </View>
      <View style={s.rowMain}>
        <Text style={s.merchant} numberOfLines={2}>
          {item.merchant}
        </Text>
        <Text style={s.rowMeta}>
          {dateLabel(item.occurredAt)} · {account?.bank ?? "Account"}{" "}
          {account?.last4 ?? ""}
        </Text>
        {(item.ownTransfer || item.status !== "POSTED") && (
          <Text style={s.badge}>{status}</Text>
        )}
      </View>
      <View style={s.rowAmount}>
        <Text style={[s.amount, credit && { color: C.green }]}>
          {credit ? "+" : "−"}
          {amount}
        </Text>
        <Text style={s.rowMeta}>
          {item.ownTransfer ? "Not in totals" : credit ? "Received" : "Paid"}
        </Text>
      </View>
    </Pressable>
  );
});

function Track() {
  const track = useTrack(),
    [query, setQuery] = useState("");
  const [month, setMonth] = useState("all"),
    [selectedId, setSelectedId] = useState<string | null>(null),
    [settings, setSettings] = useState(false);
  const history = useMemo(() => indexHistory(track.rows), [track.rows]);
  const totals = history.totals;
  const sections = useMemo(
    // Search is urgent: a deferred render can remain stale during native sync activity.
    () => sectionsFor(history, query, month),
    [history, query, month],
  );
  const selected = detailFor(track.rows, selectedId),
    featured = totals.find((m) => m.key === month) ?? totals[0];
  const accounts = useMemo(
    () => new Map(track.state.accounts.map((a) => [a.id, a])),
    [track.state.accounts],
  );
  const open = useCallback((id: string) => setSelectedId(id), []);
  const results = sections.reduce((n, section) => n + section.data.length, 0),
    complete = track.state.complete;
  const syncLabel = !track.online
    ? "Offline · saved on this phone"
    : track.syncing
      ? `Syncing · ${track.progress.toLocaleString("en-IN")} saved`
      : track.error
        ? "Sync interrupted · your saved history is safe"
        : track.state.lastSynced
          ? `Last synced ${dateLabel(Date.parse(track.state.lastSynced), true)} IST`
          : "Not synced yet";
  return (
    <SafeAreaView style={s.safe} edges={["top", "left", "right", "bottom"]}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />
      <View style={s.header}>
        <View>
          <View style={s.brand}>
            <View style={s.brandDot} />
            <Text style={s.brandText}>simplify money</Text>
          </View>
          <Text accessibilityRole="header" style={s.title}>
            Track
          </Text>
        </View>
        <View style={s.headerActions}>
          <Button
            label="Refresh transactions"
            icon="refresh-outline"
            onPress={() => void track.sync()}
          />
          <Button
            label="Connection settings"
            icon="options-outline"
            onPress={() => setSettings(true)}
          />
        </View>
      </View>
      <View style={s.syncBar}>
        <View
          style={[
            s.statusDot,
            {
              backgroundColor:
                track.error || !track.online ? "#B17837" : C.green,
            },
          ]}
        />
        <Text style={s.syncText} accessibilityLiveRegion="polite">
          {syncLabel}
        </Text>
        {track.syncing && <ActivityIndicator size="small" color={C.green} />}
      </View>
      {!!track.error && (
        <View style={s.errorBar}>
          <Text style={s.errorText}>
            {track.rows.length
              ? "Couldn’t finish updating. Keep browsing; retry when ready."
              : "Couldn’t load history. Check your server URL and connection."}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void track.sync()}
            style={s.retry}
          >
            <Text style={s.retryText}>Retry</Text>
          </Pressable>
        </View>
      )}
      <View style={s.search}>
        <Icon name="search-outline" color={C.muted} size={21} />
        <TextInput
          accessibilityLabel="Search transactions by merchant"
          placeholder="Search any merchant"
          placeholderTextColor={C.muted}
          value={query}
          onChangeText={setQuery}
          style={s.searchInput}
          autoCorrect={false}
          returnKeyType="search"
        />
        {!!query && (
          <Button
            label="Clear search"
            icon="close-circle-outline"
            onPress={() => setQuery("")}
          />
        )}
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        style={s.list}
        stickySectionHeadersEnabled
        initialNumToRender={14}
        maxToRenderPerBatch={16}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={track.syncing}
            onRefresh={() => void track.sync()}
            tintColor={C.green}
          />
        }
        ListHeaderComponent={
          <>
            <View style={s.hero}>
              <View style={s.heroTop}>
                <Text style={s.heroEyebrow}>
                  {featured
                    ? monthLabel(featured.key).toUpperCase()
                    : "YOUR MONTHLY OVERVIEW"}
                </Text>
                <Icon name="pie-chart-outline" color="#B8DAC4" />
              </View>
              <Text style={s.heroLabel}>Money out</Text>
              <Text style={s.heroAmount}>
                {featured ? money(featured.spend) : "—"}
              </Text>
              <View style={s.heroBottom}>
                <View style={{ flexShrink: 1 }}>
                  <Text style={s.heroMuted}>Money in</Text>
                  <Text style={s.heroIncome}>
                    {featured ? money(featured.income) : "—"}
                  </Text>
                </View>
                <View style={s.heroPill}>
                  <Icon name="wallet-outline" color="#DDF0E3" size={15} />
                  <Text style={s.heroPillText}>All accounts</Text>
                </View>
              </View>
              <Text style={s.heroFootnote}>
                {!complete
                  ? "Provisional · history is still loading"
                  : featured?.unvalued
                    ? `Incomplete · ${featured.unvalued} without INR value`
                    : "Posted only · own transfers excluded"}
              </Text>
            </View>
            <View style={s.historyHeading}>
              <Text accessibilityRole="header" style={s.sectionTitle}>
                Your activity
              </Text>
              <Text style={s.caption}>
                {track.rows.length.toLocaleString("en-IN")}{" "}
                {complete ? "transactions" : "loaded · partial"}
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.chips}
            >
              {["all", ...totals.map((m) => m.key)].map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: month === key }}
                  onPress={() => setMonth(key)}
                  style={[s.chip, month === key && s.chipActive]}
                >
                  <Text style={[s.chipText, month === key && s.chipTextActive]}>
                    {key === "all" ? "All months" : monthLabel(key)}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            {!!query && (
              <Text accessibilityLiveRegion="polite" style={s.resultCount}>
                {results.toLocaleString("en-IN")} matches
                {month === "all" ? " across loaded history" : " in this month"}
                {!complete ? " · sync still incomplete" : ""}
              </Text>
            )}
          </>
        }
        renderSectionHeader={({ section }) => (
          <View style={s.monthHeader}>
            <View style={s.monthTitleLine}>
              <Text accessibilityRole="header" style={s.monthTitle}>
                {monthLabel(section.key)}
              </Text>
              <Text style={s.caption}>
                {section.data.length.toLocaleString("en-IN")}
              </Text>
            </View>
            <Text style={s.monthTotals}>
              Out {money(section.totals.spend)} · In{" "}
              {money(section.totals.income)}
            </Text>
            <Text style={s.totalNote}>
              {!complete
                ? "Provisional totals"
                : section.totals.unvalued
                  ? "Incomplete INR valuation"
                  : query
                    ? "Full-month totals · results shown below"
                    : "Posted only · transfers excluded"}
            </Text>
          </View>
        )}
        renderItem={({ item }) => (
          <TransactionRow
            item={item}
            account={accounts.get(item.accountId)}
            onOpen={open}
          />
        )}
        ListEmptyComponent={
          <View style={s.empty}>
            <Icon
              name={
                track.syncing
                  ? "cloud-download-outline"
                  : query
                    ? "search-outline"
                    : "wallet-outline"
              }
              size={38}
              color={C.muted}
            />
            <Text style={s.emptyTitle}>
              {track.syncing || !track.ready
                ? "Gathering your history"
                : query
                  ? "No matching merchants"
                  : "Your history will appear here"}
            </Text>
            <Text style={s.emptyText}>
              {query
                ? "Try a different name or select All months."
                : "Start the mock server, check Connection settings, then pull down to sync. Saved transactions stay available offline."}
            </Text>
          </View>
        }
        ListFooterComponent={
          <View style={s.footer}>
            <Icon name="checkmark-circle-outline" size={16} color={C.muted} />
            <Text style={s.footerText}>
              {complete
                ? "All synced history · amounts in Indian calendar months"
                : "More history may still be missing · pull to resume"}
            </Text>
          </View>
        }
      />
      <Detail
        transaction={selected}
        account={selected ? accounts.get(selected.accountId) : undefined}
        onClose={() => setSelectedId(null)}
      />
      <Settings
        visible={settings}
        origin={track.origin}
        syncing={track.syncing}
        onClose={() => setSettings(false)}
        onSave={async (value) => {
          await track.changeOrigin(value);
          setMonth("all");
          setQuery("");
          setSelectedId(null);
        }}
      />
    </SafeAreaView>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Track />
    </SafeAreaProvider>
  );
}
