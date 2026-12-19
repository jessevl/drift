// @file command.go
// @description The `drift import-planneer` command: imports a Planneer workspace into a new Drift workspace and prints the report.
// Used by: cmd/drift (RegisterCommand).
package importer

import (
	"fmt"
	"os"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/spf13/cobra"
)

// RegisterCommand adds `import-planneer` to the app's root command. prepare, when not nil, runs after the migrations and
// before the import (the demo server uses it to create its demo user first).
func RegisterCommand(app core.App, root *cobra.Command, prepare func(core.App) error) {
	var opts Options
	var reportPath string
	cmd := &cobra.Command{
		Use:   "import-planneer",
		Short: "Import a Planneer workspace into a new Drift workspace",
		Long: "Reads a Planneer pb_data directory (data.db and storage/) read-only and creates a new workspace for --user with its pages, " +
			"task lists, tasks, whiteboards and files. Prints a Markdown report; with --dry-run nothing is written.",
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := app.RunAllMigrations(); err != nil {
				return err
			}
			if prepare != nil {
				if err := prepare(app); err != nil {
					return err
				}
			}
			rep, err := Run(cmd.Context(), app, opts)
			if rep != nil {
				md := rep.Markdown()
				fmt.Println(md)
				if reportPath != "" {
					if werr := os.WriteFile(reportPath, []byte(md), 0o644); werr != nil {
						return fmt.Errorf("write the report: %w", werr)
					}
				}
			}
			if err != nil {
				return err
			}
			if n := rep.Failures(); n > 0 {
				fmt.Fprintf(os.Stderr, "%d entries in the report could not be imported cleanly; read the Failed section.\n", n)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&opts.Source, "source", "", "Planneer pb_data directory (contains data.db and storage/)")
	cmd.Flags().StringVar(&opts.UserEmail, "user", "", "email of the Drift user who will own the new workspace")
	cmd.Flags().StringVar(&opts.WorkspaceName, "workspace", "", "name of the new Drift workspace (default: the Planneer workspace's name)")
	cmd.Flags().StringVar(&opts.SourceWorkspace, "source-workspace", "", "id or name of the Planneer workspace, when the source has more than one")
	cmd.Flags().BoolVar(&opts.DryRun, "dry-run", false, "print the report and write nothing")
	cmd.Flags().StringVar(&reportPath, "report", "", "also write the report to this file")
	root.AddCommand(cmd)
}
