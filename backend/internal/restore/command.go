// @file command.go
// @description The command line of `drift tree`: flags, the summary and the exit code.
// Used by: cmd/drift (Main).
package restore

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
)

const usage = `usage: drift tree --data <pb_data folder> --out <folder> [--workspace <name or id>] [--path <folder inside it>]
                  [--trash] [--link] [--from-index] [--dry-run]

Rebuilds the folders and files of every workspace from a data folder (a restored backup, or the live one), without a
server, an account or the network. The data folder is never written to.

  --data         the Drift data folder (the one that holds data.db and storage/)
  --out          where to write; it must not exist or be empty. One folder per workspace, named after it.
  --workspace    only this workspace (name or id)
  --path         only this folder inside the workspace (for example "Documents/Taxes")
  --trash        also write trashed files, under "<workspace> (trash)"
  --link         hard-link the files instead of copying them (instant, no extra space). A linked file IS the stored
                 file: never edit it. Needs --out on the same filesystem as the storage folder.
  --from-index   read <storage>/index/*.tsv instead of the database (files and folders only). Used automatically
                 when the data folder has no database.
  --dry-run      print what would be written and write nothing

Exit code: 0 when everything was written, 1 when something was skipped because of an error, 2 when nothing could be done.
`

// Main runs the command and returns the exit code. args exclude the program name and the word "tree".
func Main(args []string, stdout, stderr io.Writer) int {
	var o Options
	fs := flag.NewFlagSet("drift tree", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.Usage = func() { fmt.Fprint(stderr, usage) }
	fs.StringVar(&o.Data, "data", "", "")
	fs.StringVar(&o.Out, "out", "", "")
	fs.StringVar(&o.Workspace, "workspace", "", "")
	fs.StringVar(&o.Path, "path", "", "")
	fs.BoolVar(&o.Trash, "trash", false, "")
	fs.BoolVar(&o.Link, "link", false, "")
	fs.BoolVar(&o.FromIndex, "from-index", false, "")
	fs.BoolVar(&o.DryRun, "dry-run", false, "")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if fs.NArg() > 0 {
		fmt.Fprintf(stderr, "drift tree: unexpected argument %q\n\n%s", fs.Arg(0), usage)
		return 2
	}
	if o.Data == "" || o.Out == "" {
		fmt.Fprintf(stderr, "drift tree: --data and --out are required\n\n%s", usage)
		return 2
	}
	o.Stdout = stdout

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	sum, err := Run(ctx, o)
	if sum != nil {
		sum.Print(stdout, o)
	}
	if err != nil {
		fmt.Fprintf(stderr, "drift tree: %v\n", err)
		return 2
	}
	if len(sum.Skipped) > 0 {
		return 1
	}
	return 0
}

// Print writes the counts, the skipped entries and the warnings.
func (s *Summary) Print(w io.Writer, o Options) {
	verb := "written"
	if o.DryRun {
		verb = "would be written"
	}
	fmt.Fprintf(w, "\nFrom the %s, workspaces: %s\n", s.Mode, strings.Join(s.Workspaces, ", "))
	how := fmt.Sprintf("%d copied", s.Copied)
	if o.Link {
		how = fmt.Sprintf("%d linked, %d copied", s.Linked, s.Copied)
	}
	fmt.Fprintf(w, "%d folders, %d files (%s), %s %s; %d skipped\n", s.Folders, s.Files, how, humanBytes(s.Bytes), verb, len(s.Skipped))
	if o.Link && s.Linked > 0 {
		fmt.Fprintln(w, "\nWARNING: linked files share their bytes with Drift's storage folder. They are read-only; never edit,\n"+
			"move onto or overwrite them, and do not delete the storage folder expecting this copy to stay.\n"+
			"(Linked files carry the stored file's own date, not the date shown in Drift.)")
	}
	for _, x := range s.Skipped {
		fmt.Fprintf(w, "skipped: %s\n", x)
	}
	for _, x := range s.Warnings {
		fmt.Fprintf(w, "warning: %s\n", x)
	}
	if len(s.NeedsDB) > 0 {
		fmt.Fprintf(w, "\n%d native items (pages, task lists, whiteboards, bases, albums) need the database and were not written:\n", len(s.NeedsDB))
		for i, x := range s.NeedsDB {
			if i == 20 {
				fmt.Fprintf(w, "  ... and %d more\n", len(s.NeedsDB)-20)
				break
			}
			fmt.Fprintf(w, "  %s\n", x)
		}
	}
}

func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %ciB", float64(n)/float64(div), "KMGTPE"[exp])
}
