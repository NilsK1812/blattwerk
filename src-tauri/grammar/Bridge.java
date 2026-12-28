import java.io.BufferedReader;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintStream;
import java.io.UncheckedIOException;
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.security.Provider;
import java.security.SecureRandomSpi;
import java.security.Security;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.UnaryOperator;

/**
 * The only thing between Blattwerk and LanguageTool. It opens no port and no file: one line in, one line out.
 * In:  number TAB language TAB languages the document really needs, separated by commas TAB text.
 * Out: number, then what Tool.java makes of the text.
 * The files of LanguageTool are named in the property "parts".
 */
public class Bridge {
  /** There are never more than two, and the second one only stays when the document needs it often. */
  private static final Map<String, UnaryOperator<String>> TOOLS = new LinkedHashMap<>(4, 0.75f, true);

  /** LanguageTool never lets go of a language by itself. With classes of its own, everything a language has loaded goes with it. */
  @SuppressWarnings("unchecked")
  private static UnaryOperator<String> load(String lang) throws Exception {
    String[] paths = System.getProperty("parts").split(File.pathSeparator);
    URL[] parts = new URL[paths.length];
    for (int i = 0; i < parts.length; i++) parts[i] = new File(paths[i]).toURI().toURL();
    ClassLoader own = new URLClassLoader(parts, ClassLoader.getPlatformClassLoader());
    Thread.currentThread().setContextClassLoader(own);
    return (UnaryOperator<String>) own.loadClass("Tool").getConstructor(String.class).newInstance(lang);
  }

  private static String check(String line) {
    String[] in = line.split("\t", 4);
    try {
      List<String> keep = List.of(in[2].split(","));
      TOOLS.keySet().removeIf(l -> !l.equals(in[1]) && !keep.contains(l));
      UnaryOperator<String> tool = TOOLS.get(in[1]);
      if (tool == null) {
        if (TOOLS.size() > 1) TOOLS.remove(TOOLS.keySet().iterator().next());
        TOOLS.put(in[1], tool = load(in[1]));
      }
      return in[0] + tool.apply(in[3]);
    } catch (Exception | LinkageError | StackOverflowError e) {
      // One text it can not digest must not cost the others.
      return in[0] + "\u001e!";
    }
  }

  private static final String RANDOM = "/dev/urandom";
  /** Inside the wall Java may read the random numbers of the system but does not find that out, and makes its own for ten seconds at every start. */
  public static class SystemRandom extends SecureRandomSpi {
    @Override protected void engineSetSeed(byte[] seed) { /* the system has its own */ }
    @Override protected byte[] engineGenerateSeed(int n) { byte[] b = new byte[n]; engineNextBytes(b); return b; }
    @Override protected void engineNextBytes(byte[] b) {
      try (FileInputStream in = new FileInputStream(RANDOM)) {
        if (in.readNBytes(b, 0, b.length) < b.length) throw new IOException("too short");
      } catch (IOException e) { throw new UncheckedIOException(e); }
    }
  }
  private static class Source extends Provider {
    private static final long serialVersionUID = 1;
    Source() { super("Bridge", "1", ""); putService(new Service(this, "SecureRandom", "System", SystemRandom.class.getName(), null, null)); }
  }

  private static long cleaning() {
    long ms = 0;
    for (GarbageCollectorMXBean b : ManagementFactory.getGarbageCollectorMXBeans()) ms += b.getCollectionTime();
    return ms;
  }

  /** With almost no memory left, Java does little else than clean up, for minutes. That is as good as full, so it ends in the same way (see grammar.ts). */
  private static void guard() {
    try {
      for (long before = cleaning(), t = System.nanoTime(); ; ) {
        Thread.sleep(8000);
        long now = cleaning(), u = System.nanoTime();
        if (now - before > (u - t) / 1_000_000 * 0.85) Runtime.getRuntime().halt(3);
        before = now;
        t = u;
      }
    } catch (InterruptedException e) { /* nobody does that */ }
  }

  public static void main(String[] args) throws Exception {
    if (new File(RANDOM).canRead()) Security.insertProviderAt(new Source(), 1);
    OutputStream out = new FileOutputStream(FileDescriptor.out);
    // Whatever a library wants to print would otherwise end up between the answers.
    System.setOut(new PrintStream(OutputStream.nullOutputStream()));
    LinkedBlockingQueue<String> work = new LinkedBlockingQueue<>();
    Thread reader = new Thread(() -> {
      try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
        for (String l; (l = in.readLine()) != null;) work.add(l);
      } catch (Exception e) { /* the end, as below */ }
      // The input closes when Blattwerk ends, also when it crashes. Nothing may live on then, not even in the middle of a text.
      Runtime.getRuntime().halt(0);
    });
    reader.setDaemon(true);
    reader.start();
    Thread guard = new Thread(Bridge::guard);
    guard.setDaemon(true);
    guard.start();
    while (true) {
      String line = work.poll(1, TimeUnit.SECONDS);
      if (line == null) {
        // The one moment in which cleaning up disturbs nobody. Java then gives back what it does not need.
        System.gc();
        line = work.take();
      }
      out.write((check(line) + "\n").getBytes(StandardCharsets.UTF_8));
      out.flush();
    }
  }
}
