import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

// Run with the fixed Android baseline's kotlin-stdlib 1.9.22. No candidate algorithm is embedded.
public class DailyRewatchOracle {
    public static void main(String[] args) {
        long[] seeds = {0, 1, -1, 20000, 20745, 20746, Integer.MIN_VALUE,
            Integer.MAX_VALUE, 4294988041L, -4294946551L};
        int[] sizes = {0, 1, 2, 14, 15, 16, 31, 32, 33, 100, 201};
        int[] bounds = {1, 2, 3, 7, 31, 32, 33, 100, 65537,
            1073741824, 1073741825, Integer.MAX_VALUE};
        StringBuilder out = new StringBuilder("{\"shuffle\":[");
        boolean comma = false;
        for (long seed : seeds) for (int size : sizes) {
            List<Integer> input = new ArrayList<>();
            for (int i = 0; i < size; i++) input.add(i);
            List<Integer> result = kotlin.collections.CollectionsKt.shuffled(
                input, kotlin.random.RandomKt.Random((int) seed));
            if (comma) out.append(',');
            comma = true;
            out.append("{\"epochDay\":").append(seed).append(",\"size\":").append(size)
                .append(",\"order\":").append(result).append('}');
        }
        out.append("],\"bounded\":[");
        comma = false;
        for (int s = 0; s < 8; s++) for (int bound : bounds) {
            kotlin.random.Random random = kotlin.random.RandomKt.Random((int) seeds[s]);
            List<Integer> result = new ArrayList<>();
            for (int i = 0; i < 16; i++) result.add(random.nextInt(bound));
            if (comma) out.append(',');
            comma = true;
            out.append("{\"epochDay\":").append(seeds[s]).append(",\"bound\":").append(bound)
                .append(",\"values\":").append(result).append('}');
        }
        out.append("],\"calendar\":[");
        String[][] clocks = {
            {"2026-12-10T16:00:00Z", "Asia/Shanghai"},
            {"2026-12-10T15:59:59.999Z", "Asia/Shanghai"},
            {"2026-12-11T00:00:00Z", "UTC"},
            {"2026-03-08T09:59:59Z", "America/Los_Angeles"},
            {"2026-03-08T10:00:00Z", "America/Los_Angeles"},
            {"2026-11-01T08:59:59Z", "America/Los_Angeles"},
            {"2026-11-01T09:00:00Z", "America/Los_Angeles"},
            {"2026-12-10T10:00:00Z", "Pacific/Kiritimati"},
            {"2011-12-30T09:59:59Z", "Pacific/Apia"},
            {"2011-12-30T10:00:00Z", "Pacific/Apia"},
            {"1970-01-01T00:00:00Z", "America/Los_Angeles"},
            {"0070-01-02T00:00:00Z", "UTC"},
            {"0000-02-29T00:00:00Z", "UTC"},
            {"1900-03-01T00:00:00Z", "UTC"}
        };
        comma = false;
        for (String[] clock : clocks) {
            Instant instant = Instant.parse(clock[0]);
            long day = instant.atZone(ZoneId.of(clock[1])).toLocalDate().toEpochDay();
            if (comma) out.append(',');
            comma = true;
            out.append("{\"instant\":\"").append(clock[0]).append("\",\"zone\":\"")
                .append(clock[1]).append("\",\"epochMillis\":").append(instant.toEpochMilli())
                .append(",\"epochDay\":").append(day).append('}');
        }
        System.out.println(out.append("]}"));
    }
}
