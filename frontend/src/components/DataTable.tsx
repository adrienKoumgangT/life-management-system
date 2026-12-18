import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import CollectionPreferences, { type CollectionPreferencesProps } from "@cloudscape-design/components/collection-preferences";
import Header from "@cloudscape-design/components/header";
import Pagination from "@cloudscape-design/components/pagination";
import Table, { type TableProps } from "@cloudscape-design/components/table";
import TextFilter from "@cloudscape-design/components/text-filter";
import { useCollection } from "@cloudscape-design/collection-hooks";
import { useEffect, useMemo, useState, type ReactNode } from "react";

interface Prefs { pageSize: number; wrapLines: boolean; density: "comfortable" | "compact"; hidden: string[]; order: string[] }
const DEFAULTS: Prefs = { pageSize: 20, wrapLines: false, density: "comfortable", hidden: [], order: [] };

/** Display preferences are remembered per table in this browser. */
function usePrefs(id: string, pageSize?: number) {
  const key = `life.table.${id}`;
  const [prefs, setPrefs] = useState<Prefs>(() => {
    try {
      return { ...DEFAULTS, ...(pageSize ? { pageSize } : {}), ...JSON.parse(localStorage.getItem(key) ?? "{}") };
    } catch {
      return { ...DEFAULTS, ...(pageSize ? { pageSize } : {}) };
    }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* private mode: preferences just are not remembered */ }
  }, [key, prefs]);
  return [prefs, setPrefs] as const;
}

type Passthrough<T> = Omit<TableProps<T>, "items" | "header" | "filter" | "pagination" | "preferences" | "columnDefinitions" | "columnDisplay" | "empty" | "wrapLines" | "contentDensity" | "resizableColumns">;

interface Props<T> extends Passthrough<T> {
  /** Unique name, used to remember the display preferences. */
  id: string;
  items: readonly T[];
  columnDefinitions: TableProps.ColumnDefinition<T>[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headerVariant?: "h2" | "awsui-h1-sticky";
  /** Text a row can be found by. Without it there is no search box. */
  searchText?: (item: T) => string;
  searchPlaceholder?: string;
  /** Sort by this column first (needs `sortingField` or `sortingComparator` on it). */
  defaultSort?: { columnId: string; descending?: boolean };
  /** Turn paging off for lists that are already paged by the server or are short by nature. */
  paginate?: boolean;
  pageSize?: number;
  emptyText: ReactNode;
  loading?: boolean;
  /** Extra count to show, e.g. "+" when the server has more pages. */
  countSuffix?: string;
}

/** The one table of the app: sorting, search, paging, resizable and hideable columns, remembered per table. */
export function DataTable<T>({
  id, items, columnDefinitions, title, description, actions, headerVariant = "h2", searchText, searchPlaceholder, defaultSort,
  paginate = true, pageSize, emptyText, loading, countSuffix = "", ...rest
}: Props<T>) {
  const [prefs, setPrefs] = usePrefs(id, pageSize);
  const sortCol = defaultSort ? columnDefinitions.find((c) => c.id === defaultSort.columnId) : undefined;

  const { items: shown, collectionProps, filterProps, paginationProps, filteredItemsCount, actions: collection } = useCollection(items as T[], {
    filtering: searchText
      ? { filteringFunction: (item, text) => searchText(item).toLowerCase().includes(text.trim().toLowerCase()) }
      : undefined,
    pagination: paginate ? { pageSize: prefs.pageSize } : undefined,
    sorting: sortCol ? { defaultState: { sortingColumn: sortCol, isDescending: defaultSort?.descending } } : {},
  });

  // Saved order first; columns added later (not in the saved order) go at the end.
  const display = useMemo(() => {
    const ids = columnDefinitions.map((c) => c.id!);
    const ordered = [...prefs.order.filter((x) => ids.includes(x)), ...ids.filter((x) => !prefs.order.includes(x))];
    return ordered.map((cid) => ({ id: cid, visible: !prefs.hidden.includes(cid) }));
  }, [columnDefinitions, prefs.hidden, prefs.order]);
  const prefOptions: CollectionPreferencesProps.ContentDisplayOption[] = columnDefinitions.map((c) => ({
    id: c.id!, label: typeof c.header === "string" && c.header ? c.header : "Actions", alwaysVisible: !c.header,
  }));

  const filtering = !!searchText && !!filterProps.filteringText;
  const counter = filtering ? `(${filteredItemsCount}/${items.length}${countSuffix})` : `(${items.length}${countSuffix})`;

  return (
    <Table
      {...collectionProps}
      {...rest}
      items={shown}
      columnDefinitions={columnDefinitions}
      columnDisplay={display}
      resizableColumns
      wrapLines={prefs.wrapLines}
      contentDensity={prefs.density}
      loading={loading}
      loadingText="Loading"
      header={<Header variant={headerVariant} counter={counter} description={description} actions={actions}>{title}</Header>}
      filter={searchText && (
        <TextFilter {...filterProps} filteringPlaceholder={searchPlaceholder ?? "Search"} filteringAriaLabel="Search the table" countText={`${filteredItemsCount} ${filteredItemsCount === 1 ? "match" : "matches"}`} />
      )}
      pagination={paginate && paginationProps.pagesCount > 1 ? <Pagination {...paginationProps} ariaLabels={{ nextPageLabel: "Next page", previousPageLabel: "Previous page", pageLabel: (n) => `Page ${n}` }} /> : undefined}
      empty={filtering
        ? <Box textAlign="center" color="text-body-secondary" padding="s"><b>No matches</b><Box variant="p" color="inherit">Nothing fits “{filterProps.filteringText}”.</Box><Button onClick={() => collection.setFiltering("")}>Clear search</Button></Box>
        : <Box textAlign="center" color="text-body-secondary" padding="s">{emptyText}</Box>}
      preferences={
        <CollectionPreferences
          title="Table preferences"
          confirmLabel="Confirm"
          cancelLabel="Cancel"
          preferences={{ pageSize: prefs.pageSize, wrapLines: prefs.wrapLines, contentDensity: prefs.density, contentDisplay: display }}
          onConfirm={({ detail }) => setPrefs({
            pageSize: detail.pageSize ?? prefs.pageSize,
            wrapLines: !!detail.wrapLines,
            density: detail.contentDensity ?? "comfortable",
            hidden: (detail.contentDisplay ?? display).filter((c) => !c.visible).map((c) => c.id),
            order: (detail.contentDisplay ?? display).map((c) => c.id),
          })}
          pageSizePreference={paginate ? { title: "Rows per page", options: [10, 20, 50, 100].map((v) => ({ value: v, label: `${v} rows` })) } : undefined}
          wrapLinesPreference={{ label: "Wrap lines", description: "Show long text over several lines." }}
          contentDensityPreference={{ label: "Compact mode", description: "Smaller row height." }}
          contentDisplayPreference={{ title: "Columns", description: "Choose which columns to show and their order.", options: prefOptions }}
        />
      }
    />
  );
}
