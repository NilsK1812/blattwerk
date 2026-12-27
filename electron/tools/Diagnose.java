import org.languagetool.JLanguageTool;
import org.languagetool.Languages;
public class Diagnose {
  public static void main(String[] a) {
    System.err.println("tmpdir " + new java.io.File(System.getProperty("java.io.tmpdir")).getAbsolutePath() + " file.encoding " + System.getProperty("native.encoding") + " " + System.getProperty("sun.jnu.encoding"));
    step("createTempFile", () -> { java.nio.file.Path p = java.nio.file.Files.createTempFile("x", ".dic"); java.nio.file.Files.writeString(p, "x"); System.err.println(p); });
    java.io.File top = new java.io.File(System.getProperty("java.io.tmpdir")), sub = new java.io.File(top, "sub");
    step("File.createTempFile dll", () -> System.err.println(java.io.File.createTempFile("jna", ".dll", top)));
    step("mkdirs", () -> System.err.println(sub.mkdirs()));
    step("sub Files.createFile", () -> System.err.println(java.nio.file.Files.createFile(sub.toPath().resolve("a.txt"))));
    step("sub File.createTempFile txt", () -> System.err.println(java.io.File.createTempFile("jna", ".txt", sub)));
    step("sub File.createTempFile dll", () -> System.err.println(java.io.File.createTempFile("jna", ".dll", sub)));
    step("sub acl", () -> System.err.println(java.nio.file.Files.getFileAttributeView(sub.toPath(), java.nio.file.attribute.AclFileAttributeView.class).getAcl()));
    step("jna", () -> System.err.println("jna " + com.sun.jna.Native.VERSION + " " + com.sun.jna.Native.POINTER_SIZE));
    step("hunspell", () -> Class.forName("dumonts.hunspell.bindings.HunspellLibrary"));
    step("de-DE", () -> System.err.println(new JLanguageTool(Languages.getLanguageForShortCode("de-DE")).check("Das ist ein Feler und das Haus was ist groß.").size() + " found"));
  }
  interface Do { void it() throws Throwable; }
  static void step(String n, Do d) { try { d.it(); System.err.println("OK " + n); } catch (Throwable t) { System.err.println("BAD " + n); t.printStackTrace(); } }
}
