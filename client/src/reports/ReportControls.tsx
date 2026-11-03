import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  MIN_REPORT_DATE,
  MAX_REPORT_DATE,
  presetRange,
  rangeError,
  shiftDay,
  todayKey,
  type Preset,
  type ReportRange,
} from "./format";

type Props = {
  range: ReportRange;
  preset: Preset;
  search: string;
  onRange: (range: ReportRange, preset: Preset) => void;
  onSearch: (value: string) => void;
};
const presets: { id: Preset; label: string }[] = [
  { id: "today", label: "اليوم" },
  { id: "yesterday", label: "أمس" },
  { id: "week", label: "هذا الأسبوع" },
  { id: "month", label: "هذا الشهر" },
  { id: "custom", label: "فترة مخصصة" },
];
export function ReportControls({
  range,
  preset,
  search,
  onRange,
  onSearch,
}: Props) {
  const [draft, setDraft] = useState(range);
  const [customOpen, setCustomOpen] = useState(
    preset === "custom" && range.from !== range.to
  );
  const [searchDraft, setSearchDraft] = useState(search);
  const [validation, setValidation] = useState<string | null>(null);
  useEffect(() => {
    setDraft(range);
    setValidation(null);
  }, [range.from, range.to]);
  useEffect(() => {
    const timer = setTimeout(() => onSearch(searchDraft.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchDraft, onSearch]);
  const choose = (next: Preset) => {
    setCustomOpen(next === "custom");
    if (next !== "custom") onRange(presetRange(next), next);
  };
  const moveDay = (amount: number) => {
    const date = shiftDay(range.to, amount);
    onRange({ from: date, to: date }, "custom");
    setCustomOpen(false);
  };
  return (
    <section className="r-controls" aria-label="تصفية التقرير">
      <div className="r-controls-main">
        <div
          className="r-day-navigator"
          role="group"
          aria-label="التنقل بين الأيام"
        >
          <button
            className="r-icon-button"
            disabled={range.to <= MIN_REPORT_DATE}
            onClick={() => moveDay(-1)}
            aria-label="اليوم السابق"
          >
            <ChevronRight size={19} />
          </button>
          <label className="r-day-picker">
            <CalendarDays size={17} aria-hidden="true" />
            <span className="r-sr-only">اختر يوم التقرير</span>
            <input
              type="date"
              min={MIN_REPORT_DATE}
              max={MAX_REPORT_DATE}
              value={range.to}
              onChange={event => {
                if (event.target.value) {
                  onRange(
                    { from: event.target.value, to: event.target.value },
                    "custom"
                  );
                  setCustomOpen(false);
                }
              }}
            />
          </label>
          <button
            className="r-icon-button"
            onClick={() => moveDay(1)}
            disabled={range.to >= todayKey() || range.to >= MAX_REPORT_DATE}
            aria-label="اليوم التالي"
          >
            <ChevronLeft size={19} />
          </button>
        </div>
        <div className="r-presets" role="group" aria-label="فترات جاهزة">
          {presets.map(item => (
            <button
              key={item.id}
              className={
                preset === item.id && (item.id !== "custom" || customOpen)
                  ? "is-active"
                  : ""
              }
              aria-pressed={
                preset === item.id && (item.id !== "custom" || customOpen)
              }
              onClick={() => choose(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="r-timezone">توقيت الرياض · ميلادي</span>
      </div>
      {customOpen && (
        <form
          className="r-custom-range"
          onSubmit={event => {
            event.preventDefault();
            const error = rangeError(draft);
            setValidation(error);
            if (!error) onRange(draft, "custom");
          }}
        >
          <label>
            من
            <input
              type="date"
              min={MIN_REPORT_DATE}
              max={MAX_REPORT_DATE}
              value={draft.from}
              required
              onChange={event =>
                setDraft(value => ({ ...value, from: event.target.value }))
              }
            />
          </label>
          <label>
            إلى
            <input
              type="date"
              max={MAX_REPORT_DATE}
              value={draft.to}
              required
              min={draft.from < MIN_REPORT_DATE ? MIN_REPORT_DATE : draft.from}
              onChange={event =>
                setDraft(value => ({ ...value, to: event.target.value }))
              }
            />
          </label>
          <button className="r-button r-button-primary" type="submit">
            تطبيق الفترة
          </button>
          <span
            className={validation ? "r-field-error" : "r-muted"}
            role={validation ? "alert" : undefined}
          >
            {validation ?? "الأسبوع يبدأ السبت · حتى ٩٣ يوماً"}
          </span>
        </form>
      )}
      <div className="r-search-row">
        <label className="r-search">
          <Search size={18} aria-hidden="true" />
          <span className="r-sr-only">
            بحث برقم الفاتورة أو IMEI كاملاً أو آخر أربعة أرقام
          </span>
          <input
            type="search"
            maxLength={100}
            value={searchDraft}
            placeholder="رقم الفاتورة أو IMEI… حتى آخر ٤ أرقام"
            onChange={event => setSearchDraft(event.target.value)}
          />
          {searchDraft && (
            <button
              type="button"
              aria-label="مسح البحث"
              onClick={() => setSearchDraft("")}
            >
              <X size={16} />
            </button>
          )}
        </label>
        <p>البحث يطبّق على التقرير والتصدير، لا على الصفحة الحالية فقط.</p>
      </div>
    </section>
  );
}
