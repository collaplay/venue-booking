// GET /api/public/venue-availability?from=YYYY-MM-DD&to=YYYY-MM-DD
// 公開唯讀：回傳可對外出租空間被佔用的時段，供官網場租頁顯示檔期。
// 只回傳空間、日期與時間，不含任何客戶資料、活動名稱或金額。
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";

// 對外顯示的空間；教室分區（-1、-2）併回整間教室，保守顯示為已佔用
const ALIAS: Record<string, string> = {
  "4f-multipurpose-room": "4f-multipurpose-room",
  "4f-multipurpose-room-1": "4f-multipurpose-room",
  "4f-multipurpose-room-2": "4f-multipurpose-room",
  "4f-event-lounge": "4f-event-lounge",
  "4f-tik-&-sip": "4f-tik-&-sip",
  "5f-exhibition-hall": "5f-exhibition-hall",
};
const MAX_RANGE_DAYS = 93;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=60",
};

function isValidDate(s: string | null): s is string {
  return !!s && DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

function error(message: string, status: number) {
  return NextResponse.json({ success: false, error: message }, { status, headers: HEADERS });
}

export async function GET(request: NextRequest) {
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  if (!isValidDate(from) || !isValidDate(to)) {
    return error("請提供 from 與 to，格式為 YYYY-MM-DD", 400);
  }
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days < 0 || days > MAX_RANGE_DAYS) {
    return error(`查詢區間需介於 0 到 ${MAX_RANGE_DAYS} 天`, 400);
  }

  try {
    const rentals = await prisma.projectRental.findMany({
      where: {
        spaceIds: { hasSome: Object.keys(ALIAS) },
        project: { status: { not: "cancelled" } },
        date: { lte: to },
        OR: [{ endDate: { gte: from } }, { endDate: null, date: { gte: from } }],
      },
      // 只取時間、空間與狀態，確保不會帶出客戶資料
      select: {
        date: true,
        endDate: true,
        startTime: true,
        endTime: true,
        setupMinutesBefore: true,
        teardownMinutesAfter: true,
        spaceIds: true,
        project: { select: { status: true } },
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    });

    const data = rentals.map((r) => ({
      spaces: [...new Set(r.spaceIds.map((id) => ALIAS[id]).filter(Boolean))],
      date: r.date,
      endDate: r.endDate ?? r.date,
      startTime: r.startTime,
      endTime: r.endTime,
      setupMinutesBefore: r.setupMinutesBefore,
      teardownMinutesAfter: r.teardownMinutesAfter,
      // 洽談中：尚未確定，官網顯示為「洽談中」而非「已有預約」
      tentative: r.project.status === "negotiating",
    }));

    return NextResponse.json({ success: true, data }, { headers: HEADERS });
  } catch (e) {
    console.error("Failed to fetch venue availability:", e);
    return error("取得檔期失敗", 500);
  }
}
