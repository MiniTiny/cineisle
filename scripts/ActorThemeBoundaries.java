// Run this probe with Android API 34's java.util.regex engine on ART, not a desktop JVM.
// Emit a new row when the boundary behavior of a code point differs from its predecessor.
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ActorThemeBoundaries {
    private static Matcher matcher(String expression) {
        return Pattern.compile(expression, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE).matcher("");
    }

    public static void main(String[] args) {
        Matcher before = matcher("\\bq\\z");
        Matcher after = matcher("\\Aq\\b");
        Matcher wildcard = matcher(".");
        int previous = -1;
        for (int code = 0; code <= Character.MAX_CODE_POINT; code++) {
            String character = new String(Character.toChars(code));
            int mask = 0;
            if (before.reset(character + "q").find()) mask |= 1;
            if (before.reset("a" + character + "q").find()) mask |= 2;
            if (after.reset("q" + character).find()) mask |= 4;
            if (wildcard.reset(character).matches()) mask |= 8;
            if (mask != previous) System.out.println(code + " " + mask);
            previous = mask;
        }
        System.out.println((Character.MAX_CODE_POINT + 1) + " -1");
    }
}
