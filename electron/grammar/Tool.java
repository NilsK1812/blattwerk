import java.util.List;
import java.util.function.UnaryOperator;
import org.languagetool.JLanguageTool;
import org.languagetool.Languages;
import org.languagetool.rules.Rule;
import org.languagetool.rules.RuleMatch;

/**
 * LanguageTool for one language. Text in, findings out: each starts with 0x1E, its fields are separated by 0x1F and its suggestions by 0x1D.
 * Positions count UTF-16 units, as JavaScript does.
 */
public class Tool implements UnaryOperator<String> {
  private final JLanguageTool tool;

  public Tool(String lang) { tool = new JLanguageTool(Languages.getLanguageForShortCode(lang)); }

  private static String clean(String s) {
    return s == null ? "" : s.replaceAll("</?suggestion>", "\"").replaceAll("[\\x00-\\x1f]+", " ").trim();
  }

  @Override public String apply(String text) {
    StringBuilder out = new StringBuilder();
    try {
      for (RuleMatch m : tool.check(text)) {
        Rule r = m.getRule();
        List<String> all = m.getSuggestedReplacements();
        StringBuilder say = new StringBuilder();
        for (String s : all.subList(0, Math.min(6, all.size()))) say.append(say.length() > 0 ? "\u001d" : "").append(s.replaceAll("[\\x00-\\x1f]+", " "));
        out.append('\u001e').append(String.join("\u001f",
          "" + m.getFromPos(), "" + m.getToPos(), "" + m.getPatternFromPos(), "" + m.getPatternToPos(),
          r.getId(), r.isDictionaryBasedSpellingRule() ? "word" : "" + r.getLocQualityIssueType(), r.getCategory().getId().toString(), clean(m.getShortMessage()), clean(m.getMessage()), say));
      }
    } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
    return out.toString();
  }
}
