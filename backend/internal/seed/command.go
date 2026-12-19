// @file command.go
// @description The `drift seed-drive` command: fills a workspace with a large realistic tree for performance testing.
// Used by: cmd/drift (RegisterCommand) and `make bench`.
package seed

import (
	"fmt"
	"os"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
	"github.com/spf13/cobra"
)

// DefaultSeedUser owns the workspace the command creates when --workspace is not given.
const DefaultSeedUser = "seed@drift.local"

// RegisterCommand adds `seed-drive` to the app's root command.
func RegisterCommand(app core.App, root *cobra.Command) {
	var opts DriveOptions
	var baseCount, baseRows int
	var password string
	cmd := &cobra.Command{
		Use:   "seed-drive",
		Short: "Fill a workspace with a large realistic tree of folders, pages and files (performance testing)",
		Long: "Bulk-inserts folders, pages, task lists, whiteboards and files with fake blob rows, bypassing hooks, " +
			"then runs one full recount and fills the search index. Without --workspace it creates the user " + DefaultSeedUser +
			" and a workspace for it. Never run it against data you care about.",
		RunE: func(cmd *cobra.Command, args []string) error {
			// PocketBase bootstraps before any command runs; migrations are applied by serve and by this.
			if err := app.RunAllMigrations(); err != nil {
				return err
			}
			if opts.Workspace == "" {
				ws, err := EnsureSeedWorkspace(app, password)
				if err != nil {
					return err
				}
				opts.Workspace = ws
			}
			stats, err := SeedDrive(app, opts, func(format string, args ...any) { fmt.Fprintf(os.Stderr, format+"\n", args...) })
			if err != nil {
				return err
			}
			fmt.Printf("workspace %s: %d items (%d folders, %d files, %d native) in %s\n"+
				"  insert %s, full-text %s, recount %s\n", opts.Workspace, stats.Items, stats.Folders, stats.Files, stats.Native,
				stats.Total.Round(10_000_000), stats.Insert.Round(10_000_000), stats.FullText.Round(10_000_000), stats.Recount.Round(10_000_000))
			if baseCount > 0 {
				// After the drive load, so the hooks and the full-text trigger are back in place for the base items.
				ids, err := SeedBases(app, opts.Workspace, baseCount, baseRows, opts.Seed, func(format string, args ...any) { fmt.Fprintf(os.Stderr, format+"\n", args...) })
				if err != nil {
					return err
				}
				fmt.Printf("%d bases of %d rows each\n", len(ids), baseRows)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&opts.Workspace, "workspace", "", "id of the workspace to fill (default: a new one for "+DefaultSeedUser+")")
	cmd.Flags().IntVar(&opts.Items, "items", DefaultItems, "number of items to insert, folders included")
	cmd.Flags().IntVar(&opts.WideFolder, "wide-folder", DefaultWideFolder, "children of the \""+WideFolderName+"\" folder")
	cmd.Flags().IntVar(&opts.Depth, "depth", DefaultDepth, "maximum folder depth")
	cmd.Flags().IntVar(&opts.BigSubtree, "big-subtree", DefaultBigSubtree, "descendants of the \""+BigFolderName+"\" folder, for the move and delete benchmarks")
	cmd.Flags().IntVar(&baseCount, "bases", 0, "number of .dbase databases to create in the Bases folder")
	cmd.Flags().IntVar(&baseRows, "base-rows", 100_000, "rows in each database (with --bases)")
	cmd.Flags().Int64Var(&opts.Seed, "seed", DefaultSeed, "random seed; the same seed gives the same tree")
	cmd.Flags().StringVar(&password, "password", "", "password of "+DefaultSeedUser+" (default: random, so nobody can sign in); the end-to-end tests set one")
	root.AddCommand(cmd)
}

// EnsureSeedWorkspace returns the personal workspace of the seed user, creating the user if needed. A non-empty password
// is set on the user, whether it is new or not.
func EnsureSeedWorkspace(app core.App, password string) (string, error) {
	user, err := app.FindAuthRecordByEmail("users", DefaultSeedUser)
	if err != nil {
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return "", err
		}
		user = core.NewRecord(users)
		user.Set("email", DefaultSeedUser)
		user.Set("name", "Seed User")
		user.Set("verified", true)
		user.SetPassword(security.RandomString(32))
		if err := app.Save(user); err != nil {
			return "", fmt.Errorf("create %s: %w", DefaultSeedUser, err)
		}
		if user, err = app.FindRecordById("users", user.Id); err != nil {
			return "", err
		}
	}
	if password != "" {
		user.SetPassword(password)
		if err := app.Save(user); err != nil {
			return "", fmt.Errorf("set the password of %s: %w", DefaultSeedUser, err)
		}
	}
	return user.GetString("defaultWorkspace"), nil
}
